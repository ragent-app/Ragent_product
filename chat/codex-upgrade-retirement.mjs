// Invoked as the configured service user during a DEB upgrade. Ask the
// running service to check the exact account binding and negotiate idle
// retirement. Never scan for sockets, delete pathnames, or signal processes.
import { CONFIG_DIR } from '../lib/config.mjs';
import { createNativeProviderRegistry } from '../lib/provider-runtime/registry.mjs';
import { createRagentHttpClient } from '../lib/ragent-http-client.mjs';
import { readRestartDrain } from '../lib/restart-interlock.mjs';

async function retireBeforeRestart() {
  if (process.platform !== 'linux' || !process.getuid?.() || (await readRestartDrain())?.mode !== 'upgrade') return;
  const registry = createNativeProviderRegistry({ configDir: CONFIG_DIR });
  const client = createRagentHttpClient();
  for (const profile of await registry.listProviderProfiles()) {
    if (profile.agentType !== 'codex' || profile.enabled === false || !/^[A-Za-z0-9._-]{1,128}$/.test(profile.id)) continue;
    const auth = await registry.getAuthProfile(profile.authProfileId);
    if (!auth?.storageRef || (auth.authType && auth.authType !== 'oauth')) continue;
    const { response, json } = await client.request('/api/providers/' + encodeURIComponent(profile.id) + '/codex/broker/retire',
      { method: 'POST', body: {} });
    if (response.ok && json?.code === 'CODEX_BROKER_IDLE_HANDOFF_COMPLETE') {
      console.log('Ragent retired an idle Codex broker before upgrade.');
    } else if (!response.ok && json?.code !== 'CODEX_MAINTENANCE_ACCOUNT_UNVERIFIED') {
      console.warn('Ragent left a busy or unverified Codex broker untouched.');
    }
  }
}

retireBeforeRestart().catch(() => { process.exitCode = 1; });
