import { resolveRunFilePeerUid } from '../lib/linux-runner-file-access.mjs';
import { readVerifiedLinuxPeer } from './linux-run-peer-result-client.mjs';

export function separateBrokerOwner() {
  return process.platform === 'linux' && process.env.RAGENT_RUNNER_DISTINCT_IDENTITY !== '1'
    && process.env.RAGENT_RUNNER_SAME_USER?.trim() === '0';
}

function identityError(cause) {
  return Object.assign(new Error('Cannot verify Codex broker owner', { cause }), {
    code: 'CODEX_BROKER_IDENTITY_UNVERIFIED',
  });
}

export async function expectedBrokerUid() {
  if (process.platform !== 'linux') return null;
  try {
    // The control plane resolves the configured runner, never a socket owner's
    // self-reported uid. A distinct runner owns its own broker.
    const uid = separateBrokerOwner() ? await resolveRunFilePeerUid() : process.getuid();
    if (!Number.isSafeInteger(uid) || uid < 0) throw identityError();
    return uid;
  } catch (cause) { throw identityError(cause); }
}

export async function verifyBrokerPeer(socket, expectedUid) {
  if (process.platform !== 'linux') return;
  try {
    const peer = await readVerifiedLinuxPeer(socket);
    if (peer.uid !== expectedUid || socket.destroyed) throw identityError();
  } catch (cause) { throw identityError(cause); }
}

// Pause before attaching a data listener. No ping, account digest or reply is
// exchanged until the helper has inspected this exact connected descriptor.
export function onBrokerConnect(socket, uid, ready, fail) {
  if (!separateBrokerOwner() && process.env.RAGENT_RUNNER_DISTINCT_IDENTITY !== '1') {
    socket.once('connect', ready);
    return;
  }
  socket.pause();
  socket.once('connect', () => {
    void verifyBrokerPeer(socket, uid).then(() => {
      if (!socket.destroyed) { ready(); socket.resume(); }
    }).catch(fail);
  });
}
