// Run-local sudo launcher. stdin is never a password source. Only an
// explicitly interactive container exec may carry (bounded) input.
import { createRagentHttpClient } from '../lib/ragent-http-client.mjs';
import { sudoCommandArgv, SUDO_MAX_INPUT } from './linux-passwordless-sudo.mjs';

import { pathToFileURL } from 'node:url';

export async function runManagedSudo(args) {
  const argv = sudoCommandArgv(args);
  const sessionId = process.env.RAGENT_SESSION_CONTROL_SESSION_ID;
  const baseUrl = process.env.RAGENT_CHAT_BASE_URL;
  if (!argv || !sessionId || !process.env.RAGENT_SESSION_CONTROL_TOKEN || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)) {
    throw new Error('Expected a managed session and a direct sudo command. Passwords and alternate users are unsupported.');
  }
  let stdin = '';
  if (['docker', 'podman'].includes(argv[0].split('/').at(-1)) && argv[1] === 'exec' && argv.includes('-i') && !process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      stdin += chunk;
      if (Buffer.byteLength(stdin) > SUDO_MAX_INPUT) throw new Error('Container input exceeds the managed sudo limit');
    }
  }
  const client = createRagentHttpClient({ baseUrl, sessionControlToken: process.env.RAGENT_SESSION_CONTROL_TOKEN });
  const { response, json } = await client.request('/api/sessions/' + encodeURIComponent(sessionId) + '/passwordless-sudo',
    { method: 'POST', body: { argv, stdin } });
  if (!response.ok || !json) throw new Error(json?.error || 'No managed sudo response');
  if (json.stdout) process.stdout.write(json.stdout);
  if (json.stderr) process.stderr.write(json.stderr);
  if (json.truncated) process.stderr.write('sudo: managed output truncated\n');
  process.exitCode = json.timedOut ? 124 : Number.isInteger(json.exitCode) ? json.exitCode : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runManagedSudo(process.argv.slice(2)).catch(error => {
  process.stderr.write('sudo: ' + error.message + '\n');
  process.exitCode = 1;
});
