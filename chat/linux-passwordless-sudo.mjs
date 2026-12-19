// Both the control plane and the executor check this direct argv policy.
// A passwordless grant is decided by sudo for this exact invocation. Never
// extrapolate a successful sudo -v, sudo -l or a cached credential to it.
import { isHardRedlineRisk } from './approval-policy.mjs';
import { classifyRisk } from './risk-classifier.mjs';

export const SUDO_OPERATION = 'session.sudo.execute';
export const SUDO_MAX_INPUT = 128 * 1024;
const DIAGNOSTICS = new Set(['true', 'id', 'whoami', 'uname', 'uptime', 'df', 'free']);
const CONTAINER_READ = new Set(['ps', 'inspect', 'version', 'info', 'stats', 'logs', 'top']);
const CONTAINER_AUTO = new Set(['exec', 'restart', 'start', 'stop']);
const UNIT_READ = new Set(['status', 'show', 'is-active', 'is-enabled', 'is-failed', 'list-units', 'list-unit-files']);
const UNIT_AUTO = new Set(['restart', 'start', 'stop', 'reload', 'try-restart', 'daemon-reload']);

export function passwordlessRunEligible(manifest) {
  const options = manifest?.options;
  return !!options && ['owner', 'trusted_device'].includes(options.authenticatedPrincipalKind)
    && ['recommended', 'full-auto'].includes(options.riskMode)
    && !options.sessionControlChannel?.scope && !!options.sessionControlChannel?.runId
    && !options.temporaryControlAuthority && !manifest.internalOperation && !manifest.protectedDelegatedRun
    && !options.readOnlyRequired && options.accessMode !== 'read' && options.interactionMode !== 'plan'
    && !/read-only|workspace-write|plan/i.test(options.permissionMode || '')
    && manifest.executionScope?.executionIsolation === 'shared' && manifest.executionScope.accessMode === 'write';
}

export function sudoCommandArgv(args) {
  if (!Array.isArray(args)) return null;
  let index = 0;
  while (['-n', '-k', '-nk', '-kn', '--non-interactive', '--reset-timestamp'].includes(args[index])) index++;
  if (args[index] === '--') index++;
  const argv = args.slice(index);
  if (!argv.length || argv.length > 512 || argv.some(arg => typeof arg !== 'string' || arg.includes('\0'))) return null;
  if (!/^(?:\/(?:usr\/)?s?bin\/)?[a-z][a-z0-9-]*$/.test(argv[0])) return null;
  return argv;
}

export function allowedSudoInvocation({ argv, mode, stdin = '' } = {}, riskContext = null) {
  if (!['recommended', 'full-auto'].includes(mode) || !Array.isArray(argv) || sudoCommandArgv(argv)?.length !== argv.length
      || typeof stdin !== 'string' || Buffer.byteLength(stdin) > SUDO_MAX_INPUT) return false;
  const [file, ...args] = argv;
  const program = file.split('/').at(-1);
  const verb = args[0];
  const autonomous = mode === 'full-auto';
  const container = program === 'docker' || program === 'podman';
  const serviceHealth = program === 'systemctl' && ['is-active', 'is-enabled', 'is-failed'].includes(verb)
    && args.slice(1).every(arg => /^[A-Za-z0-9][A-Za-z0-9_@.-]*$/.test(arg));
  if (stdin && !(container && verb === 'exec' && autonomous && args.includes('-i'))) return false;
  // Reject alternate services, arbitrary runtimes and program launchers. The
  // controller never passes a shell string or user-supplied environment.
  if (container) {
    if (!CONTAINER_READ.has(verb) && !(autonomous && CONTAINER_AUTO.has(verb))) return false;
    if (!autonomous && (verb === 'logs' || (verb === 'inspect'
        && (!['-f', '--format'].includes(args[1])
          || !/^\{\{\s*\.State\.(Running|Status|ExitCode|StartedAt|FinishedAt)\s*\}\}$/.test(args[2])
          || !args.slice(3).every(item => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(item)))))) return false;
    if (args.some(arg => /^(?:--(?:host|context|config|privileged|pid|userns)|-H)/.test(arg))) return false;
  } else if (program === 'systemctl') {
    const action = args.find(arg => !['--no-pager', '--quiet', '-q', '--full'].includes(arg));
    if (!UNIT_READ.has(action) && !(autonomous && UNIT_AUTO.has(action))) return false;
    if (args.some(arg => /^(?:--(?:host|machine|root|image|transport)|-H|-M)/.test(arg))) return false;
  } else if (program === 'journalctl') {
    if (args.some(arg => !/^(?:--no-pager|--since|--until|--lines|--unit|--boot|--output|-[unob]|[0-9]+)(?:=[^\n]*)?$/.test(arg)
      && !/^[a-zA-Z0-9][a-zA-Z0-9_.@:-]*$/.test(arg))) return false;
  } else if (!DIAGNOSTICS.has(program) || args.some(arg => !/^[a-zA-Z0-9._=-]+$/.test(arg))) return false;
  if (!serviceHealth && args.some(arg => /(?:^|[\s=\/])(?:ragent(?:[-.\/]|$)|\.ragent\/|\.ssh\/|\.gnupg\/|\.aws\/|etc\/shadow\b)/i.test(arg))) return false;
  const literalArgv = [program, ...args];
  const risk = classifyRisk({ command: literalArgv.join(' '), literalArgv, toolName: 'Bash', cwd: '/', riskContext });
  return !isHardRedlineRisk(risk) && !risk.signals?.credential && (autonomous || risk.tier !== 'danger');
}

export function decodeSudoInvocation(token) {
  if (token?.category !== 'passwordless-sudo' || token.cwd !== '/' || typeof token.command !== 'string') return null;
  try {
    const invocation = JSON.parse(token.command);
    return invocation && allowedSudoInvocation(invocation) ? invocation : null;
  } catch { return null; }
}
