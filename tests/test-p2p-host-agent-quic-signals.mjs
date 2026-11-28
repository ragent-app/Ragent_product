#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

import { runP2PHostAgent } from '../lib/p2p-host-agent.mjs';
import { createP2PRoomId, signP2PSignal } from '../lib/p2p-signal-protocol.mjs';
import { createP2PSignalingServer } from '../p2p/signaling-server.mjs';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, timeoutMs = 8_000, description = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for: ${description}`);
    await delay(15);
  }
}

const tempDir = mkdtempSync(join(tmpdir(), 'ragent-p2p-quic-signals-'));
const resources = [];

try {
  const stubGo = join(tempDir, 'stub_quic_host.go');
  const stubExe = join(tempDir, process.platform === 'win32' ? 'stub-quic-host.exe' : 'stub-quic-host');
  writeFileSync(
    stubGo,
    `package main
import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
)
func main() {
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		line := scanner.Text()
		var msg map[string]any
		if json.Unmarshal([]byte(line), &msg) != nil {
			continue
		}
		switch msg["type"] {
		case "quic_offer":
			fmt.Println(\`{"type":"quic_answer","ufrag":"hu","pwd":"hp","certSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","alpn":"ragent-quic-v1"}\`)
			fmt.Println(\`{"type":"quic_candidate","candidate":"candidate:1 1 udp 2130706431 203.0.113.99 54321 typ srflx"}\`)
			fmt.Println(\`{"type":"datachannel_open","label":"ragent-quic","activeChannels":1}\`)
		case "quic_restart_offer":
			fmt.Println(\`{"type":"quic_restart_answer","ufrag":"hu2","pwd":"hp2"}\`)
		}
		out, _ := json.Marshal(map[string]any{"type": "stdin_echo", "received": msg})
		fmt.Println(string(out))
	}
}
`,
    'utf8',
  );
  execFileSync('go', ['build', '-o', stubExe, stubGo], { stdio: 'inherit' });

  const upstream = http.createServer((req, res) => {
    if (req.url === '/api/auth/me' && req.headers.authorization === `Bearer rda_${'c'.repeat(64)}`) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  resources.push(() => new Promise((resolve) => upstream.close(resolve)));

  const signaling = createP2PSignalingServer({ host: '127.0.0.1', port: 0 });
  const sigAddr = await signaling.listen();
  resources.push(() => signaling.close());
  const signalingUrl = `http://127.0.0.1:${sigAddr.port}`;

  const secret = 'quic-signals-contract-secret';
  const roomId = createP2PRoomId(secret);
  const handoffId = '0123456789abcdef0123456789abcdef';
  const invalidations = [];
  let pushListener = null;

  const consoleLogs = [];
  const origLog = console.log;
  console.log = (...args) => {
    consoleLogs.push(args.map(String).join(' '));
    origLog(...args);
  };
  resources.push(() => { console.log = origLog; });

  const agent = await runP2PHostAgent({
    signalingUrl,
    roomId,
    secret,
    binaryPath: stubExe,
    localBaseUrl: `http://127.0.0.1:${upstream.address().port}`,
    handoffId,
    onDemand: true,
    idleTimeoutMs: 5_000,
    subscribeOwnerInvalidations: (fn) => {
      pushListener = fn;
      return () => { pushListener = null; };
    },
  });
  resources.push(async () => { agent.stop(); await agent.done; });
  await agent.ready;
  await agent.joined;
  assert.equal(agent.hasActiveChild(), false, 'on-demand watcher starts without Go child');

  const mobileSignals = [];
  const mobile = new WebSocket(`ws://127.0.0.1:${sigAddr.port}/signal`);
  await new Promise((resolve, reject) => { mobile.once('open', resolve); mobile.once('error', reject); });
  resources.push(async () => { try { mobile.close(); } catch {} });
  mobile.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'signal') mobileSignals.push(msg.envelope?.payload);
  });
  mobile.send(JSON.stringify({ type: 'join', roomId, role: 'mobile' }));
  await delay(40);

  // 1. quic_offer triggers onDemand lazy spawn and buffers trickled quic_candidate
  let seq = 1;
  mobile.send(JSON.stringify({
    type: 'signal',
    roomId,
    envelope: signP2PSignal({
      roomId,
      secret,
      seq: seq++,
      payload: { type: 'quic_offer', ufrag: 'cu1', pwd: 'cp1', certSha256: 'a'.repeat(64), alpn: 'ragent-quic-v1', handoffId },
    }),
  }));
  mobile.send(JSON.stringify({
    type: 'signal',
    roomId,
    envelope: signP2PSignal({
      roomId,
      secret,
      seq: seq++,
      payload: { type: 'quic_candidate', candidate: 'candidate:1 1 udp 2130706431 198.51.100.12 40000 typ srflx' },
    }),
  }));

  await until(() => agent.hasActiveChild(), 4_000, 'Go child lazy-spawned on quic_offer');
  await until(
    () => mobileSignals.some((p) => p?.type === 'quic_answer')
      && mobileSignals.some((p) => p?.type === 'quic_candidate')
      && mobileSignals.some((p) => p?.type === 'stdin_echo' && p.received?.type === 'quic_candidate'),
    4_000,
    'quic_offer and buffered quic_candidate forwarded and answered',
  );
  const echoes = mobileSignals.filter((p) => p?.type === 'stdin_echo').map((p) => p.received?.type);
  assert.deepEqual(echoes.slice(0, 2), ['quic_offer', 'quic_candidate']);

  // Verify quic_candidate log hygiene: never logs raw IP/port from candidate
  const quicCandidateLog = consoleLogs.find((l) => l.includes('sidecar -> signaling type=quic_candidate'));
  assert.ok(quicCandidateLog, 'expected quic_candidate log line');
  assert.equal(quicCandidateLog.includes('203.0.113.99'), false, 'candidate IP must not be logged');
  assert.equal(quicCandidateLog.includes('54321'), false, 'candidate port must not be logged');

  // 2. Authenticate bearer on loopback proxy -> unlock push invalidation
  const authRes = await fetch(`${agent.gatewayUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer rda_${'c'.repeat(64)}` },
  });
  assert.equal(authRes.status, 200);
  assert.ok(pushListener, 'push invalidation listener should be active after bearer auth');

  // 3. quic_restart_offer with matching handoffId preserves active channel & push state
  mobile.send(JSON.stringify({
    type: 'signal',
    roomId,
    envelope: signP2PSignal({
      roomId,
      secret,
      seq: seq++,
      payload: { type: 'quic_restart_offer', ufrag: 'cu2', pwd: 'cp2', handoffId },
    }),
  }));
  await until(() => mobileSignals.some((p) => p?.type === 'quic_restart_answer'), 3_000, 'quic_restart_answer received');
  assert.equal(agent.isDataChannelIdle(), false, 'quic_restart_offer must not reset openDataChannelCount');

  pushListener({ type: 'sessions_invalidated' });
  await until(
    () => mobileSignals.some((p) => p?.type === 'stdin_echo' && p.received?.type === 'push_invalidation'),
    3_000,
    'push_invalidation remains active across quic_restart_offer',
  );

  // 4. quic_restart_offer with wrong handoffId is dropped
  mobile.send(JSON.stringify({
    type: 'signal',
    roomId,
    envelope: signP2PSignal({
      roomId,
      secret,
      seq: seq++,
      payload: { type: 'quic_restart_offer', ufrag: 'cu3', pwd: 'cp3', handoffId: 'f'.repeat(32) },
    }),
  }));
  await until(
    () => consoleLogs.some((l) => l.includes('handoff-generation-mismatch')),
    2_000,
    'mismatched handoffId on quic_restart_offer must be rejected',
  );
  assert.equal(
    mobileSignals.filter((p) => p?.type === 'stdin_echo' && p.received?.ufrag === 'cu3').length,
    0,
  );
  assert.equal(invalidations.length, 0);

  console.log('test-p2p-host-agent-quic-signals: ok');
} finally {
  for (const cleanup of resources.reverse()) {
    try { await cleanup(); } catch {}
  }
  rmSync(tempDir, { recursive: true, force: true });
}
