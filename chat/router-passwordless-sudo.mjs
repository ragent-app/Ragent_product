import { randomUUID } from 'node:crypto';
import { readBody } from '../lib/utils.mjs';
import { allowedSudoInvocation, passwordlessRunEligible, SUDO_OPERATION } from './linux-passwordless-sudo.mjs';
import { canIssueSessionControl, isStrictLoopbackRequest } from './session-control-capability.mjs';
import { executePrivilegedOp, loadOrCreatePrivilegedSigningKeys } from './privileged-signing-keys.mjs';
import { PRIVILEGED_TOKEN_AUTH_MODE_SUDO } from './privileged-token.mjs';

// Only a signed, live session-control principal can reach this route. Keep
// it separate from both interactive owner approval and provider shell gates.
export async function handlePasswordlessSudo({ req, res, principal, getRun, getRunManifest, getSession, resolveRiskMode, writeJson }) {
  const deny = () => writeJson(res, 403, { error: 'Managed sudo is unavailable for this operation. Use the normal approval channel if available.' });
  res.setHeader('Cache-Control', 'no-store');
  if (process.platform !== 'linux' || process.env.RAGENT_RUNNER_SAME_USER === '0'
      || process.env.RAGENT_RUNTIME_MODE === 'proot' || !isStrictLoopbackRequest(req)
      || principal?.capabilityOperation !== SUDO_OPERATION || principal.sessionId !== principal.rootSessionId) return deny();
  const { runId, sessionId, turnId } = principal;
  try {
    const { argv, stdin = '' } = JSON.parse(await readBody(req, 256 * 1024));
    const manifest = await getRunManifest(runId);
    const session = await getSession(sessionId);
    const mode = resolveRiskMode(session);
    const invocation = { argv, stdin, mode };
    if (!session || !passwordlessRunEligible(manifest) || manifest.sessionId !== sessionId
        || manifest.requestId !== turnId || manifest.options.riskMode !== mode
        || session.privilegeRoutingEnabled === false || session.interactionMode === 'plan'
        || !canIssueSessionControl({ principalKind: manifest.options.authenticatedPrincipalKind, session })
        || !allowedSudoInvocation(invocation, manifest.executionScope.riskContext)) return deny();
    await loadOrCreatePrivilegedSigningKeys();
    const run = await getRun(runId);
    if (!run || run.id !== runId || run.sessionId !== sessionId || run.state !== 'running'
        || run.runnerLaunchMode !== 'runner-lifecycle' || run.cancelRequested || run.finalizedAt || res.destroyed) return deny();
    const result = await executePrivilegedOp({
      opId: 'sudo_' + randomUUID(), category: 'passwordless-sudo', command: JSON.stringify(invocation), cwd: '/',
    }, { runId, sessionId, turnId, authMode: PRIVILEGED_TOKEN_AUTH_MODE_SUDO, timeoutMs: 610_000 });
    if (!result.ok) return writeJson(res, 502, { error: result.code || 'Managed sudo failed' });
    const { exitCode, stdout, stderr, truncated, timedOut } = result;
    writeJson(res, 200, { exitCode, stdout, stderr, truncated, timedOut });
  } catch {
    writeJson(res, 500, { error: 'Managed sudo could not complete. Check the privileged executor audit before retrying.' });
  }
}
