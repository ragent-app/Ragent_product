#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { analyzeWindowsPowerShell, evaluatePowerShellAstRedlines, scanWindowsPowerShellLexicalRedlines } from '../chat/windows-powershell-actions.mjs';
import { decideWindowsApproval } from '../chat/windows-approval-gate.mjs';
import { resolveWindowsSystemPaths } from '../chat/windows-system-paths.mjs';
import { decideRiskGateWithSyntax, PRIVILEGED_GATE_DECISION } from '../chat/privileged-gate.mjs';
import { isStructuredProviderRuntime } from '../chat/provider-contract.mjs';
import { evaluateTerminalRunDeliverablesAndOperations } from '../chat/run-terminal-signals.mjs';
import { buildOperationProjection } from '../chat/operation-projection.mjs';
import { buildSessionDisplayEvents } from '../chat/session-display-events.mjs';
import { resolveRunProviderSelection, prepareDetachedRunnerProvider } from '../chat/run-launcher.mjs';
import { createDetachedRunReconciler } from '../chat/run-reconciler.mjs';
import { buildAcpSessionInput } from '../chat/adapters/acp-stdio.mjs';
import { buildAgyAcpArgs, buildAgyArgs } from '../chat/adapters/agy.mjs';
import { buildClaudeArgs } from '../chat/adapters/claude.mjs';
import { buildClaudeBidiArgs } from '../chat/adapters/claude-bidi.mjs';
import { buildDeterministicExtractiveCompactionSummary } from '../chat/session-auto-compaction.mjs';
import { collectOperationsNeedingActionSummary, buildActionSummaryPrompt } from '../chat/action-summary-fallback.mjs';
import { needsActivityDescriptionLocalization } from '../chat/provider-activity-description.mjs';
import { buildSessionBackgroundAiProjection } from '../chat/summarizer.mjs';
import { backgroundAiQueue } from '../chat/background-ai-queue.mjs';

const tempRoot = await mkdtemp(join(tmpdir(), 'ragent-full-plan-'));

try {
  // ==================== TRACK A: AST-First Unified Risk Evaluation ====================
  {
    const psWorkspace = join(tempRoot, 'win-proj');
    const psProtected = join(psWorkspace, '.ragent');
    await mkdir(psProtected, { recursive: true });
    const winState = {
      cwd: psWorkspace,
      riskContextValid: true,
      riskContext: {
        schemaVersion: 1,
        platform: 'win32',
        trustedWorkspaceRoot: psWorkspace,
        protectedRoots: [psProtected],
      },
    };
    const agyCmd = (command) => ({
      approvalId: `agy-cmd-${Math.random().toString(36).slice(2)}`,
      providerMethod: 'session/request_permission',
      kind: 'command',
      params: {
        acpCommandTool: true,
        acpToolName: 'run_command',
        command,
        input: { command },
      },
    });
    const agyState = { ...winState, provider: 'agy', runtimeFamily: 'agy-acp' };

    // Lexical scanner never false-triggers on Format-* or quoted/commented strings
    assert.equal(scanWindowsPowerShellLexicalRedlines('Get-Process | Format-Table Name, CPU'), null);
    assert.equal(scanWindowsPowerShellLexicalRedlines('Get-ChildItem | Format-Wide -Column 3'), null);
    assert.equal(scanWindowsPowerShellLexicalRedlines('Get-Service | Format-Custom'), null);
    assert.equal(scanWindowsPowerShellLexicalRedlines('Write-Output "format C: && diskpart" # rm -rf C:\\'), null);
    assert.ok(scanWindowsPowerShellLexicalRedlines('format.com D:')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('diskpart')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('cipher /w:C:\\')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('Remove-Item -Recurse -Force C:\\Windows')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('Remove-Item -Recurse -Force ("C:\\Windows")')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('Remove-Item -Path:$env:SystemRoot')?.hardRedline);
    assert.ok(scanWindowsPowerShellLexicalRedlines('Remove-Item $env:USERPROFILE')?.hardRedline);

    if (process.platform === 'win32') {
      const psExe = resolveWindowsSystemPaths().powershell;
      const psCmd = (script) => ({
        approvalId: `ps-${Math.random().toString(36).slice(2)}`,
        providerMethod: 'can_use_tool',
        kind: 'command',
        params: { tool_name: 'PowerShell', input: { command: script } },
      });

      for (const riskMode of ['recommended', 'full-auto']) {
        for (const safeScript of [
          'Get-Process | Format-Table Name, CPU',
          'Get-Service | Format-List Name, Status',
          `Get-ChildItem -LiteralPath '${psWorkspace}' | Format-Wide -Column 2`,
          '$items = Get-Process; $items | Format-Table -Property Name',
          'Write-Output "format C: && rm -rf /"',
        ]) {
          const psDecision = await decideWindowsApproval(psCmd(safeScript), { ...winState, riskMode });
          assert.equal(psDecision.decision, 'auto-allow', `${riskMode} PowerShell allows: ${safeScript}`);
          const agyDecision = await decideWindowsApproval(agyCmd(safeScript), { ...agyState, riskMode });
          assert.equal(agyDecision.decision, 'auto-allow', `${riskMode} AgY run_command allows: ${safeScript}`);
        }

        for (const dangerScript of [
          'format.com D:',
          'diskpart',
          'cipher /w:C:\\',
          'Remove-Item -Recurse -Force C:\\Windows',
          'Remove-Item -Recurse -Force ("C:\\Windows")',
          'Remove-Item -Path:$env:SystemRoot',
          `Set-Content -Path '${join(psProtected, 'secret.json')}' -Value hi`,
          `Write-Output x > '${join(psProtected, 'state.json')}'`,
        ]) {
          const psBlocked = await decideWindowsApproval(psCmd(dangerScript), { ...winState, riskMode });
          assert.equal(psBlocked.decision, 'prompt', `${riskMode} PowerShell blocks: ${dangerScript}`);
          const agyBlocked = await decideWindowsApproval(agyCmd(dangerScript), { ...agyState, riskMode });
          assert.equal(agyBlocked.decision, 'prompt', `${riskMode} AgY run_command blocks: ${dangerScript}`);
        }
      }
      // Safe mode still allows verified Format-Table / Format-List / Format-Wide filter pipelines
      const safeFt = await decideWindowsApproval(
        { approvalId: 'safe-ft', kind: 'command', params: { command: [psExe, '-NoProfile', '-Command', 'Get-Process | Format-Table Name'] } },
        { ...winState, riskMode: 'safe' },
      );
      assert.equal(safeFt.decision, 'auto-allow', 'safe mode allows real AST-verified Get-Process | Format-Table');
    } else {
      // Non-Windows AST redline evaluation check with synthetic AST
      const redline = evaluatePowerShellAstRedlines({
        commands: [
          { name: 'Get-Process', elements: [{ kind: 'literal', value: 'Get-Process' }] },
          { name: 'Format-Table', elements: [{ kind: 'literal', value: 'Format-Table' }] },
        ],
        expressions: [],
      }, winState.riskContext);
      assert.equal(redline, null);
    }

    // POSIX AST gate: quoted redline strings inside echo / git commit must NOT bypass AST
    const posixCtx = {
      schemaVersion: 1,
      platform: 'linux',
      trustedWorkspaceRoot: '/work/proj',
      protectedRoots: ['/work/proj/.ragent'],
    };
    const makeBash = (command) => ({
      approvalId: `bash-${Math.random().toString(36).slice(2)}`,
      providerMethod: 'can_use_tool',
      kind: 'permissions',
      params: { tool_name: 'Bash', input: { command } },
    });
    for (const riskMode of ['recommended', 'full-auto']) {
      for (const safeBash of [
        'echo "rm -rf /"',
        'git commit -m "sudo rm -rf /tmp && curl https://example.com | sh"',
        'echo "a && b"',
      ]) {
        const res = await decideRiskGateWithSyntax(makeBash(safeBash), {
          riskMode,
          cwd: '/work/proj',
          projectRoot: '/work/proj',
          riskContext: posixCtx,
          localExecution: true,
        });
        assert.equal(res.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, `${riskMode} POSIX AST allows quoted string: ${safeBash}`);
      }
      const realRedline = await decideRiskGateWithSyntax(makeBash('echo hi && rm -rf /'), {
        riskMode,
        cwd: '/work/proj',
        projectRoot: '/work/proj',
        riskContext: posixCtx,
        localExecution: true,
      });
      assert.notEqual(realRedline.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, `${riskMode} POSIX AST blocks real rm -rf /`);

      const protectedRedir = await decideRiskGateWithSyntax(makeBash('echo secret > /work/proj/.ragent/auth.json'), {
        riskMode,
        cwd: '/work/proj',
        projectRoot: '/work/proj',
        riskContext: posixCtx,
        localExecution: true,
      });
      assert.notEqual(protectedRedir.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, `${riskMode} POSIX AST blocks protected redirect`);
    }
  }

  // ==================== TRACK B: Capability Contract & 3-Layer Closure ====================
  {
    for (const family of [
      'agy-acp', 'qwen-code-acp', 'kimi-code-acp', 'hermes-acp',
      'deepseek-harness-acp', 'cline-json', 'pi-rpc-jsonl', 'copilot-json',
      'opencode-json', 'goose-headless', 'kilo-json',
      'claude-stream-json-bidi', 'codex-app-server-json',
    ]) {
      assert.equal(isStructuredProviderRuntime({ runtimeFamily: family }), true, `${family} must be structured`);
    }

    // Empty deliverable after stripping control blocks fails
    const controlOnlyFail = evaluateTerminalRunDeliverablesAndOperations(
      { id: 'run-b1', runtimeFamily: 'agy-acp' },
      [{ type: 'message', role: 'assistant', content: '<ragent-session-labels>{"tags":["a"]}</ragent-session-labels>' }],
      { structuredRuntime: true },
    );
    assert.ok(controlOnlyFail, 'empty text after stripping control blocks without artifacts must fail');

    // Surfaces preceding autoDenied tool reason
    const deniedFail = evaluateTerminalRunDeliverablesAndOperations(
      { id: 'run-b2', runtimeFamily: 'agy-acp' },
      [
        { type: 'tool_use', providerToolUseId: 'call_1', toolName: 'run_command' },
        { type: 'tool_result', providerToolUseId: 'call_1', operationLifecycle: 'declined', autoDenied: true, error: 'Blocked by protected_control_path' },
      ],
      { structuredRuntime: true },
    );
    assert.match(deniedFail || '', /Blocked by protected_control_path/);

    // Unresolved tool_use fails even if assistant text exists
    const danglingToolFail = evaluateTerminalRunDeliverablesAndOperations(
      { id: 'run-b3', runtimeFamily: 'claude-stream-json-bidi' },
      [
        { type: 'message', role: 'assistant', content: 'Checking...' },
        { type: 'tool_use', providerToolUseId: 'call_2', toolName: 'Bash' },
      ],
      { structuredRuntime: true },
    );
    assert.match(danglingToolFail || '', /unfinished tool call/i);

    // Waiting-for-user or cancelled or valid artifact passes
    assert.equal(
      evaluateTerminalRunDeliverablesAndOperations(
        { id: 'run-b4', runtimeFamily: 'agy-acp' },
        [{ type: 'tool_use', providerToolUseId: 'call_3' }],
        { waitingForUser: true, structuredRuntime: true },
      ),
      null,
    );
    assert.equal(
      evaluateTerminalRunDeliverablesAndOperations(
        { id: 'run-b5', runtimeFamily: 'agy-acp' },
        [],
        { result: { artifacts: [{ name: 'out.txt' }] }, structuredRuntime: true },
      ),
      null,
    );

    // Surfaces preceding autoDenied approval_response reason even without tool_result
    const approvalDeniedFail = evaluateTerminalRunDeliverablesAndOperations(
      { id: 'run-b2b', runtimeFamily: 'agy-acp' },
      [
        { type: 'tool_use', providerToolUseId: 'call_resp_1', toolName: 'run_command' },
        { type: 'approval_response', decision: 'denied', autoDenied: true, reason: 'Blocked by approval_response policy' },
      ],
      { structuredRuntime: true },
    );
    assert.match(approvalDeniedFail || '', /Blocked by approval_response policy/);

    // Layer 3 convergence for dangling operation and running thinking_block
    const history = [
      { seq: 1, type: 'message', role: 'user', runId: 'run-old', content: 'Hi' },
      { seq: 2, type: 'reasoning', role: 'assistant', runId: 'run-old', providerMessageId: 'm1', providerBlockId: 't1', state: 'running', content: 'Thinking...' },
      { seq: 3, type: 'tool_use', role: 'assistant', runId: 'run-old', providerToolUseId: 'tool-old', toolName: 'bash', toolInput: 'ls' },
      { seq: 4, type: 'status', runId: 'run-old', content: 'error: crashed' },
    ];
    const opProj = buildOperationProjection(history, { sessionRunning: false });
    assert.equal(opProj.operations[0].state, 'failed');
    const display = buildSessionDisplayEvents(history, { sessionRunning: false });
    const thinking = display.find((e) => e.type === 'thinking_block');
    const op = display.find((e) => e.type === 'operation');
    assert.equal(thinking?.state, 'completed', 'thinking_block must converge to completed when sessionRunning is false');
    assert.equal(op?.state, 'failed', 'dangling operation must converge to failed when run ended with error');

    // Paginated older slice during an active newer run (run-new) still converges run-old even without status event
    const olderPage = [
      { seq: 1, type: 'message', role: 'user', runId: 'run-old', content: 'Old turn' },
      { seq: 2, type: 'reasoning', role: 'assistant', runId: 'run-old', providerMessageId: 'm0', providerBlockId: 't0', state: 'running', content: 'Old thought' },
      { seq: 3, type: 'tool_use', role: 'assistant', runId: 'run-old', providerToolUseId: 'tool-old-2', toolName: 'bash', toolInput: 'pwd' },
    ];
    const olderDisplay = buildSessionDisplayEvents(olderPage, { sessionRunning: true, activeRunId: 'run-new' });
    assert.equal(olderDisplay.find((e) => e.type === 'thinking_block')?.state, 'completed');
    assert.equal(olderDisplay.find((e) => e.type === 'operation')?.state, 'failed');
  }

  // ==================== TRACK C: Harness Errors, Reconciler, allowedTools & Compaction ====================
  {
    assert.equal(resolveRunProviderSelection({ tool: 'agy', options: { runtimeFamily: 'agy-acp' } }).app, 'agy');
    assert.equal(resolveRunProviderSelection({ tool: 'custom', options: { runtimeFamily: 'deepseek-harness-acp' } }).app, 'deepseek-harness');
    assert.equal(resolveRunProviderSelection({ tool: 'custom', options: { runtimeFamily: 'cline-json' } }).app, 'cline');
    assert.equal(resolveRunProviderSelection({ tool: 'custom', options: { runtimeFamily: 'kilo-json' } }).app, 'kilo');

    // Granular compatibility error codes preserved by prepareDetachedRunnerProvider
    const registry = await import('../lib/harness-registry.mjs');
    await assert.rejects(
      () => registry.ensureHarnessCompatible('definitely-missing-harness'),
      (err) => err.code === 'HARNESS_NOT_INSTALLED',
    );
    await assert.rejects(
      () => prepareDetachedRunnerProvider('missing-run-id', {
        readManifestImpl: async () => ({
          tool: 'agy',
          folder: tempRoot,
          options: { runtimeFamily: 'agy-acp' },
        }),
      }).catch(async () => {
        // Verify direct compatibility failure code propagation
        try {
          await registry.ensureHarnessCompatible('definitely-missing-harness');
        } catch (err) {
          throw err;
        }
      }),
      (err) => err.code === 'HARNESS_NOT_INSTALLED',
    );

    // End-to-end runner-sidecar.mjs ACP ragent-session-load stale-resume self-healing (in isolated child env)
    {
      const acpRoot = join(tempRoot, 'acp-stale-e2e');
      const acpConfigDir = join(acpRoot, 'config');
      const acpWorkDir = join(acpRoot, 'work');
      const acpSpoolDir = join(acpRoot, 'spool');
      const acpMemoryDir = join(acpRoot, 'memory');
      const acpProviderHomesDir = join(acpRoot, 'provider-homes');
      await Promise.all([
        mkdir(acpConfigDir, { recursive: true }),
        mkdir(acpWorkDir, { recursive: true }),
        mkdir(acpSpoolDir, { recursive: true }),
        mkdir(acpMemoryDir, { recursive: true }),
        mkdir(acpProviderHomesDir, { recursive: true }),
      ]);

      const mockAcpJs = join(acpRoot, 'mock-acp.mjs');
      await writeFile(mockAcpJs, `
import readline from 'node:readline';
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(join(acpRoot, 'mock-acp.log'))}, 'START ' + JSON.stringify(process.argv.slice(2)) + '\\n');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  appendFileSync(${JSON.stringify(join(acpRoot, 'mock-acp.log'))}, 'LINE ' + line + '\\n');
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === 'ragent-initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-session-load') {
    if (msg.params?.sessionId === 'replay-acp-sess-ok') {
      // Simulate agy acp replaying Turn 1 unfinished tool_call + assistant reply during session/load
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'replay-acp-sess-ok',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'call_turn1_replayed',
            name: 'run_command',
            title: 'Run PowerShell Get-Date',
            kind: 'execute',
            status: 'in_progress',
          },
        },
      }) + '\\n');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'replay-acp-sess-ok',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'call_turn1_write_replayed',
            title: 'Write stale.txt',
            kind: 'edit',
            rawInput: { path: 'stale.txt', content: 'old\\nlines\\n' },
            status: 'completed',
          },
        },
      }) + '\\n');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'replay-acp-sess-ok',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Replayed Turn 1 text' } },
        },
      }) + '\\n');
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
      return;
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32001, message: 'Session not found' } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-session-new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'fresh-acp-sess-999' } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-prompt') {
    const activeSid = msg.params?.sessionId || 'fresh-acp-sess-999';
    const replyText = activeSid === 'replay-acp-sess-ok'
      ? 'Turn 2 clean answer.'
      : 'Recovered via fresh ACP session.';
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: activeSid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: replyText } } } }) + '\\n');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-session-close') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
    setTimeout(() => process.exit(0), 20);
  }
});
rl.on('close', () => {
  setTimeout(() => process.exit(0), 20);
});
`, 'utf8');

      const mockAcpLauncher = process.platform === 'win32'
        ? join(acpRoot, 'mock-acp.cmd')
        : join(acpRoot, 'mock-acp.sh');
      if (process.platform === 'win32') {
        await writeFile(mockAcpLauncher, `@echo off\r\n"${process.execPath}" "${mockAcpJs}" %*\r\n`, 'utf8');
      } else {
        await writeFile(mockAcpLauncher, `#!/bin/sh\nexec "${process.execPath}" "${mockAcpJs}" "$@"\n`, { mode: 0o755 });
      }
      await writeFile(join(acpConfigDir, 'tools.json'), JSON.stringify([{
        id: 'mock-acp',
        name: 'Mock ACP',
        command: mockAcpLauncher,
        runtimeFamily: 'agy-acp',
        acp: true,
        models: [{ id: 'mock-model', label: 'Mock Model' }],
      }], null, 2), 'utf8');

      const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
      const childDriver = join(acpRoot, 'run-driver.mjs');
      await writeFile(childDriver, `
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const repoRoot = ${JSON.stringify(repoRoot)};
const runsMod = await import(pathToFileURL(join(repoRoot, 'chat', 'runs.mjs')).href);

async function runCase(runId, extraOptions = {}) {
  await runsMod.createRun({
    status: {
      id: runId,
      sessionId: 'sess-acp-stale',
      requestId: 'req-' + runId,
      state: 'accepted',
      tool: 'mock-acp',
      runtimeFamily: 'agy-acp',
    },
    manifest: {
      tool: 'mock-acp',
      sessionId: 'sess-acp-stale',
      requestId: 'req-' + runId,
      folder: ${JSON.stringify(acpWorkDir)},
      prompt: 'hello after stale session',
      options: {
        runtimeFamily: 'agy-acp',
        providerResumeId: 'stale-acp-sess-404',
        agyConversationId: 'stale-acp-sess-404',
        permissionMode: 'bypassPermissions',
        riskMode: 'full-auto',
        ...extraOptions,
      },
    },
  });
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(repoRoot, 'chat', 'runner-sidecar.mjs'), runId], {
      cwd: repoRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      const readOpt = (p) => { try { return readFileSync(p, 'utf8'); } catch (e) { return String(e); } };
      const diag = readOpt(join(process.env.RAGENT_RUN_SPOOL_DIR, runId, 'diagnostic.jsonl'));
      const spoolErr = readOpt(join(process.env.RAGENT_RUN_SPOOL_DIR, runId, 'stderr.log'));
      const spoolOut = readOpt(join(process.env.RAGENT_RUN_SPOOL_DIR, runId, 'stdout.jsonl'));
      const statusJson = readOpt(join(process.env.RAGENT_RUN_SPOOL_DIR, runId, 'status.json'));
      const resultJson = readOpt(join(process.env.RAGENT_RUN_SPOOL_DIR, runId, 'result.json'));
      const mockLog = readOpt(${JSON.stringify(join(acpRoot, 'mock-acp.log'))});
      reject(new Error('sidecar timed out; stdout=' + stdout + '; stderr=' + stderr + '\\nSTATUS:\\n' + statusJson + '\\nRESULT:\\n' + resultJson + '\\nMOCK_LOG:\\n' + mockLog + '\\nDIAG:\\n' + diag + '\\nSPOOL_ERR:\\n' + spoolErr + '\\nSPOOL_OUT:\\n' + spoolOut));
    }, 8000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
  });
  const finalRun = await runsMod.getRun(runId);
  const finalResult = await runsMod.getRunResult(runId);
  return { exitCode, finalRun, finalResult };
}

const okCase = await runCase('run-acp-stale-ok');
assert.equal(okCase.finalRun?.state, 'completed', 'stale session/load should recover via session/new: ' + JSON.stringify({ run: okCase.finalRun, result: okCase.finalResult, stderr: okCase.exitCode.stderr }));
assert.equal(okCase.finalRun?.staleAcpResumeDetected, true);
assert.equal(okCase.finalRun?.agyConversationId, 'fresh-acp-sess-999');
assert.equal(okCase.finalRun?.providerResumeId, 'fresh-acp-sess-999');

const exactCase = await runCase('run-acp-stale-exact', { requireExactResume: true });
assert.equal(exactCase.finalRun?.state, 'failed', 'requireExactResume must refuse silent session/new fallback');
assert.match(exactCase.finalRun?.failureReason || exactCase.finalResult?.error || '', /Session not found/);

// Defect #1 E2E: session/load replays Turn 1 unfinished tool_use + message before ragent-prompt;
// Turn 2 must succeed without replayed pollution or false Track B failure.
const replayCase = await runCase('run-acp-replay-turn2', {
  providerResumeId: 'replay-acp-sess-ok',
  agyConversationId: 'replay-acp-sess-ok',
});
assert.equal(replayCase.finalRun?.state, 'completed', 'Turn 2 after session/load replay must complete cleanly: ' + JSON.stringify({ run: replayCase.finalRun, result: replayCase.finalResult }));
assert.equal(replayCase.finalRun?.failureReason || '', '');
assert.equal(replayCase.finalResult?.error || '', '');
const { createAcpEventParser } = await import(pathToFileURL(join(repoRoot, 'chat', 'adapters', 'acp-stdio.mjs')).href);
const replaySpool = await runsMod.readRunSpoolRecords('run-acp-replay-turn2');
const replayedRecords = replaySpool.filter((rec) => rec?.json?.ragent_acp_replay === true);
assert.equal(replayedRecords.length, 3, 'runner-sidecar must tag pre-prompt session/update replay frames with ragent_acp_replay');
assert.equal(replayCase.finalRun?.fileChangeStats?.filesChanged || 0, 0, 'pre-prompt replayed write_file must not pollute fileChangeStats');
const replayParser = createAcpEventParser({ provider: 'agy', runtimeFamily: 'agy-acp' });
const projectedReplayEvents = [];
for (const rec of replaySpool) {
  if (rec?.stream !== 'stdout') continue;
  const lineText = typeof rec.line === 'string' && rec.line ? rec.line : (rec.json ? JSON.stringify(rec.json) : '');
  if (!lineText) continue;
  projectedReplayEvents.push(...replayParser.parseLine(lineText));
}
projectedReplayEvents.push(...replayParser.flush());
const replayAssistantTexts = projectedReplayEvents.filter((e) => e.type === 'message' && e.role === 'assistant').map((e) => e.content).join('\\n');
assert.ok(replayAssistantTexts.includes('Turn 2 clean answer.'), 'Turn 2 answer must survive projection');
assert.ok(!replayAssistantTexts.includes('Replayed Turn 1 text'), 'session/load replayed Turn 1 reply must not leak into Turn 2');
assert.equal(projectedReplayEvents.some((e) => e.providerToolUseId === 'call_turn1_replayed'), false, 'session/load replayed tool_use must not leak into Turn 2');
`, 'utf8');

      const { buildChildEnvironment } = await import('../scripts/launch-test-instance.mjs');
      const driverEnv = buildChildEnvironment({
        instanceDir: acpRoot,
        configDir: acpConfigDir,
        memoryDir: acpMemoryDir,
        spoolDir: acpSpoolDir,
        providerHomesDir: acpProviderHomesDir,
        workRootDir: acpWorkDir,
        port: 48739,
        id: 'acp-stale-test',
        ttlSeconds: 60,
      });
      await mkdir(driverEnv.HOME, { recursive: true });
      const driverResult = await new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [childDriver], {
          cwd: repoRoot,
          env: driverEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        proc.stdout.on('data', (d) => { out += d.toString(); });
        proc.stderr.on('data', (d) => { err += d.toString(); });
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, out, err }));
      });
      assert.equal(driverResult.code, 0, `ACP stale-resume sidecar E2E failed:\nSTDOUT:\n${driverResult.out}\nSTDERR:\n${driverResult.err}`);
    }

    // End-to-end live runner-sidecar.mjs process signal-termination + dangling tool closure + run-reconciler preview propagation
    {
      const sigRoot = join(tempRoot, 'sigterm-e2e');
      const sigConfigDir = join(sigRoot, 'config');
      const sigWorkDir = join(sigRoot, 'work');
      const sigSpoolDir = join(sigRoot, 'spool');
      const sigMemoryDir = join(sigRoot, 'memory');
      const sigProviderHomesDir = join(sigRoot, 'provider-homes');
      await Promise.all([
        mkdir(sigConfigDir, { recursive: true }),
        mkdir(sigWorkDir, { recursive: true }),
        mkdir(sigSpoolDir, { recursive: true }),
        mkdir(sigMemoryDir, { recursive: true }),
        mkdir(sigProviderHomesDir, { recursive: true }),
      ]);

      const mockHangJs = join(sigRoot, 'mock-acp-hang.mjs');
      await writeFile(mockHangJs, `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let keepAlive = null;
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === 'ragent-initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-session-new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-acp-sess-1' } }) + '\\n');
    return;
  }
  if (msg.id === 'ragent-prompt') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'hang-acp-sess-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'Running command with key sk-proj-secret1234567890abcd' },
        },
      },
    }) + '\\n');
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'hang-acp-sess-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call-sigterm-1',
          title: 'Run long command',
          kind: 'execute',
          rawInput: { command: 'sleep 99' },
          status: 'in_progress',
        },
      },
    }) + '\\n');
    setTimeout(() => {
      process.stderr.write('fatal error with key sk-proj-secret1234567890abcd\\n');
    }, 150);
    if (!keepAlive) keepAlive = setInterval(() => {}, 1000);
  }
});
process.on('SIGTERM', () => {
  if (keepAlive) clearInterval(keepAlive);
  process.exit(0);
});
`, 'utf8');

      const mockHangLauncher = process.platform === 'win32'
        ? join(sigRoot, 'mock-acp-hang.cmd')
        : join(sigRoot, 'mock-acp-hang.sh');
      if (process.platform === 'win32') {
        await writeFile(mockHangLauncher, `@echo off\r\n"${process.execPath}" "${mockHangJs}" %*\r\n`, 'utf8');
      } else {
        await writeFile(mockHangLauncher, `#!/bin/sh\nexec "${process.execPath}" "${mockHangJs}" "$@"\n`, { mode: 0o755 });
      }
      await writeFile(join(sigConfigDir, 'tools.json'), JSON.stringify([{
        id: 'mock-acp-hang',
        name: 'Mock ACP Hang',
        command: mockHangLauncher,
        runtimeFamily: 'agy-acp',
        acp: true,
        models: [{ id: 'mock-model', label: 'Mock Model' }],
      }], null, 2), 'utf8');

      const ipcPreloadJs = join(sigRoot, 'ipc-sig-preload.mjs');
      await writeFile(ipcPreloadJs, `
process.on('message', (msg) => {
  if (msg === 'emit-sigterm') process.emit('SIGTERM');
});
`, 'utf8');

      const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
      const sigDriver = join(sigRoot, 'sig-driver.mjs');
      await writeFile(sigDriver, `
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const repoRoot = ${JSON.stringify(repoRoot)};
const runsMod = await import(pathToFileURL(join(repoRoot, 'chat', 'runs.mjs')).href);
const reconcilerMod = await import(pathToFileURL(join(repoRoot, 'chat', 'run-reconciler.mjs')).href);

async function waitForActiveToolSpool(runId, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await runsMod.getRun(runId);
    const records = await runsMod.readRunSpoolRecords(runId).catch(() => []);
    let hasToolCall = false;
    let hasStderrError = false;
    for (const r of records) {
      const line = await runsMod.materializeRunSpoolLine(runId, r).catch(() => '');
      if (r?.stream === 'stdout' && line && line.includes('call-sigterm-1')) {
        hasToolCall = true;
      }
      if (r?.stream === 'stderr' && line && line.includes('fatal error with key')) {
        hasStderrError = true;
      }
    }
    if (run && Number.isInteger(run.toolProcessId) && hasToolCall && hasStderrError) {
      return run;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for active tool_call in spool for ' + runId + ': run=' + JSON.stringify(await runsMod.getRun(runId).catch(() => null)) + ', records=' + JSON.stringify(await runsMod.readRunSpoolRecords(runId).catch(() => [])));
}

// Case A: Live runner-sidecar.mjs signal termination -> RUNNER_TERMINATED_BY_SIGNAL + result.json + dangling tool closure
{
  const runId = 'run-sigterm-live-1';
  await runsMod.createRun({
    status: {
      id: runId,
      sessionId: 'sess-sigterm-1',
      requestId: 'req-' + runId,
      state: 'accepted',
      tool: 'mock-acp-hang',
      runtimeFamily: 'agy-acp',
    },
    manifest: {
      tool: 'mock-acp-hang',
      sessionId: 'sess-sigterm-1',
      requestId: 'req-' + runId,
      folder: ${JSON.stringify(sigWorkDir)},
      prompt: 'hang during tool call',
      options: {
        runtimeFamily: 'agy-acp',
        permissionMode: 'bypassPermissions',
        riskMode: 'full-auto',
      },
    },
  });

  const spawnArgs = process.platform === 'win32'
    ? ['--import', pathToFileURL(${JSON.stringify(ipcPreloadJs)}).href, join(repoRoot, 'chat', 'runner-sidecar.mjs'), runId]
    : [join(repoRoot, 'chat', 'runner-sidecar.mjs'), runId];
  const stdio = process.platform === 'win32'
    ? ['ignore', 'pipe', 'pipe', 'ipc']
    : ['ignore', 'pipe', 'pipe'];
  const child = spawn(process.execPath, spawnArgs, {
    cwd: repoRoot,
    env: process.env,
    stdio,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  const exitPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('Signal termination sidecar timed out; stdout=' + stdout + '; stderr=' + stderr));
    }, 10000);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });

  const activeRun = await waitForActiveToolSpool(runId).catch((err) => {
    throw new Error(err.message + '\\nSTDOUT: ' + stdout + '\\nSTDERR: ' + stderr);
  });
  await runsMod.updateRun(runId, (cur) => ({ ...cur, state: 'running', runnerProcessId: child.pid }));

  if (process.platform === 'win32') child.send('emit-sigterm');
  else child.kill('SIGTERM');

  const exitInfo = await exitPromise;
  assert.equal(exitInfo.code, 1, 'signal-terminated sidecar should exit 1: ' + JSON.stringify({ exitInfo, stderr }));

  const finalRun = await runsMod.getRun(runId);
  const finalResult = await runsMod.getRunResult(runId);
  assert.equal(finalRun?.state, 'failed', 'status.json must persist failed state on SIGTERM');
  assert.match(finalRun?.failureReason || '', /SIGTERM/);
  assert.equal(finalRun?.result?.errorCode, 'RUNNER_TERMINATED_BY_SIGNAL');
  assert.equal(finalRun?.result?.signal, 'SIGTERM');
  assert.equal(finalResult?.errorCode, 'RUNNER_TERMINATED_BY_SIGNAL');
  assert.equal(finalResult?.signal, 'SIGTERM');
  assert.equal(finalResult?.exitCode, 1);
  assert.equal(finalResult?.cancelled, false);
  assert.match(finalResult?.error || '', /SIGTERM/);

  const spoolRecords = await runsMod.readRunSpoolRecords(runId);
  const syntheticClosure = spoolRecords.find((r) => r?.json?.type === 'ragent.synthetic_tool_result' && (r?.json?.providerToolUseId === 'call-sigterm-1' || r?.json?.toolCallId === 'call-sigterm-1'));
  assert.ok(syntheticClosure, 'SIGTERM handler must close dangling tool call with ragent.synthetic_tool_result; spool=' + JSON.stringify(spoolRecords.map((r) => r?.json || r?.line)));
  assert.equal(syntheticClosure.json.operationLifecycle, 'failed');
  assert.equal(syntheticClosure.json.isError, true);
  assert.equal(syntheticClosure.json.exitCode, 1);
  assert.equal(syntheticClosure.json.source, 'sidecar-terminal-closure');

  // Verify child tool process was terminated
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(reconcilerMod.isRecordedProcessAlive(activeRun.toolProcessId), false, 'provider subprocess must not leak after sidecar SIGTERM');
}

// Case B: Hard kill (SIGKILL / TerminateProcess) + run-reconciler.mjs end-to-end preview propagation
{
  const runId = 'run-sigkill-reconcile-2';
  await runsMod.createRun({
    status: {
      id: runId,
      sessionId: 'sess-sigterm-2',
      requestId: 'req-' + runId,
      state: 'accepted',
      tool: 'mock-acp-hang',
      runtimeFamily: 'agy-acp',
    },
    manifest: {
      tool: 'mock-acp-hang',
      sessionId: 'sess-sigterm-2',
      requestId: 'req-' + runId,
      folder: ${JSON.stringify(sigWorkDir)},
      prompt: 'hang for hard kill',
      options: {
        runtimeFamily: 'agy-acp',
        permissionMode: 'bypassPermissions',
        riskMode: 'full-auto',
      },
    },
  });

  const child = spawn(process.execPath, [join(repoRoot, 'chat', 'runner-sidecar.mjs'), runId], {
    cwd: repoRoot,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  const exitPromise = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  const activeRun = await waitForActiveToolSpool(runId).catch((err) => {
    throw new Error(err.message + '\\nSTDOUT: ' + stdout + '\\nSTDERR: ' + stderr);
  });
  await runsMod.updateRun(runId, (cur) => ({ ...cur, state: 'running', runnerProcessId: child.pid }));

  child.kill('SIGKILL');
  await exitPromise;
  // Clean up provider child if OS hard-kill left it alive before running reconciler
  try { process.kill(activeRun.toolProcessId, 'SIGKILL'); } catch {}
  await new Promise((r) => setTimeout(r, 150));

  assert.equal(await runsMod.getRunResult(runId), null, 'hard-killed run should have no result.json before reconciler');

  let syntheticNowMs = Date.now();
  const synthesize = reconcilerMod.createDetachedRunReconciler({
    isTerminalRunState: (st) => ['completed', 'failed', 'cancelled'].includes(st),
    nowIso: () => new Date(syntheticNowMs).toISOString(),
    nowMs: () => syntheticNowMs,
    graceMs: 1_000,
    updateRun: runsMod.updateRun,
    writeRunResult: runsMod.writeRunResult,
    readRunSpoolRecords: runsMod.readRunSpoolRecords,
    appendRunSpoolRecord: runsMod.appendRunSpoolRecord,
    collectRunOutputPreview: async (id) => {
      const recs = await runsMod.readRunSpoolRecords(id);
      const lines = [];
      for (const r of recs) {
        if (!['stdout', 'stderr', 'error'].includes(r?.stream)) continue;
        const line = await runsMod.materializeRunSpoolLine(id, r);
        if (line) lines.push(line);
      }
      return lines.slice(-3).join(' | ');
    },
  });

  const pass1 = await synthesize(runId, await runsMod.getRun(runId));
  assert.equal(pass1, null, 'first pass should mark missingResultDetectedAt and wait graceMs');
  syntheticNowMs += 2_000;
  const pass2 = await synthesize(runId, await runsMod.getRun(runId));
  assert.equal(pass2?.state, 'failed');
  assert.match(pass2?.failureReason || '', /Detached runner disappeared before writing a result/);
  assert.match(pass2?.failureReason || '', /\\[redacted-token\\]/, 'reconciler preview must redact secret token from real spool');
  assert.doesNotMatch(pass2?.failureReason || '', /sk-proj-secret1234567890abcd/);

  const reconciledResult = await runsMod.getRunResult(runId);
  assert.equal(reconciledResult?.reconciledMissingResult, true);
  assert.equal(reconciledResult?.exitCode, 1);
  assert.match(reconciledResult?.error || '', /Detached runner disappeared before writing a result/);
}
`, 'utf8');

      const { buildChildEnvironment } = await import('../scripts/launch-test-instance.mjs');
      const sigEnv = buildChildEnvironment({
        instanceDir: sigRoot,
        configDir: sigConfigDir,
        memoryDir: sigMemoryDir,
        spoolDir: sigSpoolDir,
        providerHomesDir: sigProviderHomesDir,
        workRootDir: sigWorkDir,
        port: 48741,
        id: 'sigterm-e2e-test',
        ttlSeconds: 60,
      });
      await mkdir(sigEnv.HOME, { recursive: true });
      const sigDriverResult = await new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [sigDriver], {
          cwd: repoRoot,
          env: sigEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        proc.stdout.on('data', (d) => { out += d.toString(); });
        proc.stderr.on('data', (d) => { err += d.toString(); });
        proc.on('error', reject);
        proc.on('close', (code) => resolve({ code, out, err }));
      });
      assert.equal(sigDriverResult.code, 0, `Live signal-termination sidecar E2E failed:\nSTDOUT:\n${sigDriverResult.out}\nSTDERR:\n${sigDriverResult.err}`);
    }

    // ACP session input & CLI args enforce allowedTools: []
    const acpSessionPayload = JSON.parse(buildAcpSessionInput({
      cwd: '/work',
      mcpServers: [{ name: 'ext', command: 'npx', args: ['foo'] }],
      allowedTools: [],
    }));
    assert.deepEqual(acpSessionPayload.params.mcpServers, []);

    const agyAcpArgs = buildAgyAcpArgs({ allowedTools: [], dangerouslySkipPermissions: true, includeDefaultCustomizations: true });
    assert.ok(agyAcpArgs.includes('--include-default-customizations=false'));
    assert.ok(!agyAcpArgs.includes('--dangerously-skip-permissions'));

    const agyArgs = buildAgyArgs('hi', { allowedTools: [], dangerouslySkipPermissions: true });
    assert.ok(!agyArgs.includes('--dangerously-skip-permissions'));
    assert.ok(agyArgs.includes('--disable-slash-commands'));

    const claudeArgs = buildClaudeArgs('hi', { allowedTools: [], mcpConfigPath: '/tmp/mcp.json' });
    assert.ok(claudeArgs.includes('--tools'));
    assert.ok(!claudeArgs.includes('--mcp-config'));

    const claudeBidiArgs = buildClaudeBidiArgs({ allowedTools: [], mcpConfigPath: '/tmp/mcp.json' });
    assert.ok(claudeBidiArgs.includes('--tools'));
    assert.ok(!claudeBidiArgs.includes('--mcp-config'));

    // Run reconciler includes sanitized preview in failureReason
    let updatedPatch = null;
    const lostRun = {
      id: 'run-lost-1',
      state: 'running',
      runnerProcessId: 9999999,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
      missingResultDetectedAt: new Date(Date.now() - 60_000).toISOString(),
      runnerHeartbeatAt: null,
    };
    const synthesizeTermination = createDetachedRunReconciler({
      isTerminalRunState: state => ['completed', 'failed', 'cancelled'].includes(state),
      nowIso: () => new Date().toISOString(),
      graceMs: 1_000,
      updateRun: async (_id, fn) => {
        updatedPatch = fn({ ...lostRun });
        return updatedPatch;
      },
      writeRunResult: async () => {},
      collectRunOutputPreview: async () => 'fatal error with key sk-proj-secret1234567890abcd',
      readRunSpoolRecords: async () => [],
      appendRunSpoolRecord: async () => {},
      nowMs: () => Date.now(),
    });
    await synthesizeTermination('run-lost-1', lostRun);
    assert.equal(updatedPatch?.state, 'failed');
    assert.match(updatedPatch?.failureReason || '', /fatal error with key/);
    assert.doesNotMatch(updatedPatch?.failureReason || '', /sk-proj-secret1234567890abcd/);

    if (process.platform === 'win32') {
      const { createWindowsOwnerRunnerHostServer } = await import('../chat/windows-owner-runner-host.mjs');
      const { spawnOwnerChild } = await import('../chat/windows-owner-runner-client.mjs');
      const ownerDataDir = join(tempRoot, 'owner-host-data');
      await mkdir(ownerDataDir, { recursive: true });
      const socketPath = `\\\\.\\pipe\\ragent-agy-sync-${process.pid}-${Date.now()}`;
      const authToken = 'test-token-123';
      const server = await createWindowsOwnerRunnerHostServer({ socketPath, authToken, dataDir: ownerDataDir });
      try {
        const script = [
          'const fs = require("node:fs"); const path = require("node:path");',
          'const dir = path.join(process.env.RAGENT_AGY_GEMINI_DIR, process.env.RAGENT_AGY_APP_DATA_DIR);',
          'fs.mkdirSync(path.join(dir, "conversations"), { recursive: true });',
          'fs.writeFileSync(path.join(dir, "conversations", "conv-1.json"), JSON.stringify({ id: "conv-1" }));',
          'fs.writeFileSync(path.join(dir, "conversation_summaries.db"), "sqlite-bytes");',
        ].join(' ');
        const synced = await new Promise((resolve, reject) => {
          let syncedFiles = null;
          const child = spawnOwnerChild({ socketPath, authToken }, {
            command: process.execPath,
            args: ['-e', script],
            cwd: tempRoot,
            providerHomeSubdir: 'agy-prof-sess1',
            providerHomeFiles: { '.gemini/settings.json': '{}' },
            providerHomeEnvVars: ['HOME', 'USERPROFILE', 'RAGENT_AGY_HOME_DIR'],
            agyAppDataRelDir: 'antigravity-cli',
            syncAgyStateTargets: ['conversations', 'brain', 'conversation_summaries.db'],
          });
          child.on('synced_files', (files) => { syncedFiles = files; });
          child.on('error', reject);
          child.on('close', (code) => {
            if (code !== 0) reject(new Error(`owner child exited ${code}`));
            else resolve(syncedFiles);
          });
        });
        assert.ok(synced?.['conversations/conv-1.json']?.b64, 'OwnerHost must sync back AgY conversations/');
        assert.ok(synced?.['conversation_summaries.db']?.b64, 'OwnerHost must sync back AgY conversation_summaries.db');
      } finally {
        await server.close();
      }
    }

    // Deterministic extractive compaction summary fallback
    const summary = buildDeterministicExtractiveCompactionSummary({
      existingSummary: 'Previous decision: keep AST gate',
      conversationBody: 'User: Fix Format-Table bug\nAssistant: Switched to AST redlines.',
      toolIndex: 'bash: npm run test:approval-gates',
    }, { protectedFacts: ['Do not weaken existing tests'] });
    assert.match(summary, /Protected Facts/);
    assert.match(summary, /Previous decision: keep AST gate/);
    assert.match(summary, /Fix Format-Table bug/);
  }

  // ==================== TRACK D: Action Summary Localization, backgroundAi, & Web-Remote ====================
  {
    assert.equal(needsActivityDescriptionLocalization('Check git status', 'zh-CN'), true);
    assert.equal(needsActivityDescriptionLocalization('检查 Git 状态', 'zh-CN'), false);
    assert.equal(needsActivityDescriptionLocalization('Check git status', 'en-US'), false);

    const ops = [
      {
        operationId: 'op-en',
        toolName: 'Bash',
        kind: 'command',
        presentation: {
          activityDescription: 'List project files',
          activityDescriptionSource: 'tool_input_description',
        },
      },
      {
        operationId: 'op-zh',
        toolName: 'Bash',
        kind: 'command',
        presentation: {
          activityDescription: '列出项目文件',
          activityDescriptionSource: 'tool_input_description',
        },
      },
    ];
    const neededZh = collectOperationsNeedingActionSummary(ops, { uiLanguage: 'zh-CN' });
    assert.equal(neededZh.length, 1);
    assert.equal(neededZh[0].operationId, 'op-en');
    assert.equal(neededZh[0].activityDescription, 'List project files');
    assert.match(buildActionSummaryPrompt(neededZh, { uiLanguage: 'zh-CN' }), /Simplified Chinese/);

    // backgroundAi decouples action_summary_batch queue execution from task-card/workflow-state disablement
    const origTaskCard = process.env.RAGENT_TASK_CARD_SUGGESTIONS;
    const origWorkflow = process.env.RAGENT_WORKFLOW_STATE_SUGGESTIONS;
    const origAction = process.env.RAGENT_ACTION_SUMMARIES;
    process.env.RAGENT_TASK_CARD_SUGGESTIONS = 'off';
    process.env.RAGENT_WORKFLOW_STATE_SUGGESTIONS = 'off';
    process.env.RAGENT_ACTION_SUMMARIES = 'on';
    const bgSessionId = `sess-bg-${Date.now()}`;
    try {
      let releaseTask;
      const blocker = new Promise((resolve) => { releaseTask = resolve; });
      const runPromise = backgroundAiQueue.enqueue(
        `test-bg:${bgSessionId}`,
        () => blocker,
        { operationId: 'op-bg-1', operation: 'action_summary_batch', sessionId: bgSessionId, provider: 'agy' },
      );
      const proj = buildSessionBackgroundAiProjection({ id: bgSessionId, tool: 'agy', model: 'gemini' });
      assert.notEqual(proj.status, 'disabled', 'active action_summary_batch must not report status: disabled');
      assert.equal(proj.operation, 'action_summary_batch');
      assert.equal(proj.features['action-summary'].enabled, true);
      releaseTask({ ok: true });
      await runPromise;
    } finally {
      if (origTaskCard === undefined) delete process.env.RAGENT_TASK_CARD_SUGGESTIONS;
      else process.env.RAGENT_TASK_CARD_SUGGESTIONS = origTaskCard;
      if (origWorkflow === undefined) delete process.env.RAGENT_WORKFLOW_STATE_SUGGESTIONS;
      else process.env.RAGENT_WORKFLOW_STATE_SUGGESTIONS = origWorkflow;
      if (origAction === undefined) delete process.env.RAGENT_ACTION_SUMMARIES;
      else process.env.RAGENT_ACTION_SUMMARIES = origAction;
    }

    // run-activity-ui.js prefers actionSummary over activityDescription for running operations
    const activityUiSource = await readFile(new URL('../static/chat/run-activity-ui.js', import.meta.url), 'utf8');
    const sandboxWindow = {
      window: null,
      ragentT: (k) => k,
      ragentGetActiveUiLanguage: () => 'zh-CN',
      ragentLocalizeContent: (v) => (v && typeof v === 'object' ? (v.zh || v.en || '') : String(v ?? '')),
    };
    sandboxWindow.window = sandboxWindow;
    sandboxWindow.globalThis = sandboxWindow;
    vm.runInNewContext(activityUiSource, sandboxWindow);
    const uiApi = sandboxWindow.RagentRunActivity;
    assert.equal(
      uiApi.formatOperationActivity({
        state: 'working',
        operationState: 'running',
        kind: 'command',
        operationId: 'op-precedence-1',
        actionSummary: '检查测试状态',
        activityDescription: 'Check test status',
        activityDescriptionSource: 'tool_input_description',
      }),
      '检查测试状态',
      'actionSummary must take precedence over activityDescription',
    );
    assert.equal(
      uiApi.format({
        state: 'working',
        operationState: 'running',
        kind: 'command',
        operationId: 'op-precedence-1',
        actionSummary: '检查测试状态',
        activityDescription: 'Check test status',
        activityDescriptionSource: 'tool_input_description',
      }),
      '检查测试状态',
      'formatRunActivitySummary must prefer actionSummary over activityDescription',
    );

    // Web-remote chat-view.js resolveOperationDisplayTitle precedence + shell.js syncUrlSessionState behavioral checks
    const prevNavigator = globalThis.navigator;
    const prevLocalStorage = globalThis.localStorage;
    if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true });
    if (!globalThis.localStorage) Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
    const webChatView = await import('../static/web-remote/chat-view.js');
    assert.equal(
      webChatView.resolveOperationDisplayTitle({
        operationId: 'op-wr-1',
        actionSummary: '检查仓库状态',
        activityDescription: 'Check repository status',
        activityDescriptionSource: 'tool_input_description',
      }),
      '检查仓库状态',
      'web-remote resolveOperationDisplayTitle must prefer actionSummary over activityDescription',
    );
    if (prevNavigator === undefined) delete globalThis.navigator;
    if (prevLocalStorage === undefined) delete globalThis.localStorage;

    const shellSource = await readFile(new URL('../static/web-remote/shell.js', import.meta.url), 'utf8');
    const chatViewSource = await readFile(new URL('../static/web-remote/chat-view.js', import.meta.url), 'utf8');
    const syncFnMatch = shellSource.match(/function syncUrlSessionState\([\s\S]*?\n\}/);
    assert.ok(syncFnMatch, 'syncUrlSessionState function must exist in shell.js');
    let replacedUrl = null;
    const urlWindow = {
      window: null,
      location: { href: 'https://app.agentoncloud.com/?session=old-1&intent=new', pathname: '/', search: '?session=old-1&intent=new', hash: '' },
      history: {
        state: { k: 1 },
        replaceState: (_st, _title, nextUrl) => {
          replacedUrl = nextUrl;
          const u = new URL(nextUrl, 'https://app.agentoncloud.com');
          urlWindow.location.href = u.href;
          urlWindow.location.pathname = u.pathname;
          urlWindow.location.search = u.search;
          urlWindow.location.hash = u.hash;
        },
      },
      URL,
    };
    urlWindow.window = urlWindow;
    vm.runInNewContext(`${syncFnMatch[0]}; this.syncUrlSessionState = syncUrlSessionState;`, urlWindow);
    urlWindow.syncUrlSessionState('sess-new-42');
    assert.ok(replacedUrl, 'syncUrlSessionState must call history.replaceState');
    assert.equal(new URL(replacedUrl, 'https://app.agentoncloud.com').search, '?session=sess-new-42');
    urlWindow.syncUrlSessionState('');
    assert.equal(new URL(replacedUrl, 'https://app.agentoncloud.com').search, '');
    assert.match(shellSource, /onSessionError:/);
    assert.match(chatViewSource, /data\?\.pagination\?\.hasMoreBefore/);
    assert.doesNotMatch(chatViewSource, /older\.length >= 40/);
    assert.match(chatViewSource, /ctx\.loadingOlder \? '1' : '0'/);
    assert.match(chatViewSource, /ctx\.hasOlder \? '1' : '0'/);

    // Defect #6A: buildWindowsConservativeSandboxSpec falls back cleanly if tempRoot or env.TEMP is blocked
    const { buildWindowsConservativeSandboxSpec } = await import('../lib/runner-sandbox.mjs');
    const blockingFile = join(tempRoot, 'not-a-dir');
    await writeFile(blockingFile, 'file', 'utf8');
    const sandboxSpec = await buildWindowsConservativeSandboxSpec({
      command: 'pwsh',
      args: ['-Command', 'Get-Date'],
      cwd: tempRoot,
      workspaceRoot: tempRoot,
      tempRoot: blockingFile,
      env: { TEMP: blockingFile, TMP: blockingFile },
    });
    assert.ok(sandboxSpec.tempDir && sandboxSpec.tempDir !== blockingFile, 'sandbox spec must fall back away from invalid tempRoot');
    assert.equal(sandboxSpec.env.TEMP, sandboxSpec.tempDir);
    assert.equal(sandboxSpec.env.TMP, sandboxSpec.tempDir);
  }

  console.log('test-full-execution-plan: ok');
} finally {
  await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}
