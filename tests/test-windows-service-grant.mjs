import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { windowsServiceControlSigningBytes, windowsServiceOwnerSigningBytes, windowsServiceOwnerDenialSigningBytes, windowsServiceReviewSigningBytes } from '../chat/windows-service-grant.mjs';
import { createWindowsPrivilegedBrokerClient } from '../chat/windows-privileged-broker.mjs';

const grant = { version: 1, keyId: 'key', brokerInstallationId: 'broker', policyGeneration: 3, requestId: 'request',
  sessionId: 'session', runId: 'run', turnId: 'turn', actionId: 'action', nonce: '0123456789abcdefghijklmn',
  serviceName: '服务 示例 & one', action: 'restart-service', definitionHash: 'a'.repeat(64), authorization: 'owner',
  issuedMs: 1800000000000, expiresMs: 1800000060000 };
const bytes = windowsServiceControlSigningBytes(grant);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'd7db1e9d7244ead223e88378eaa25b2f85986b31952ba81d51601b8b292bc94a');
assert.equal(createHash('sha256').update(windowsServiceOwnerSigningBytes(grant)).digest('hex'), '7e4faa3815e3e5dcff5ffc8d64f6b87f25b963b7283afe17b773e279fb4e196e');
assert.equal(createHash('sha256').update(windowsServiceOwnerDenialSigningBytes(grant)).digest('hex'), '490b56bfcdc6f1f162210c6b5a4570bc6bc9d4ebfa1ec019aa3ba375dd48f772');
assert.equal(createHash('sha256').update(windowsServiceReviewSigningBytes(grant)).digest('hex'), '268dee47a1e902e048a7fe1ef04ba916f7ee01f16a7ffde3f5530b243fa0f72e');
const keys = generateKeyPairSync('ed25519');
const signature = sign(null, bytes, keys.privateKey);
const ownerKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const deviceId = 'a'.repeat(64);
const deviceSignature = sign('sha256', windowsServiceOwnerSigningBytes(grant), ownerKeys.privateKey).toString('base64');
assert.equal(verify('sha256', windowsServiceOwnerSigningBytes(grant), ownerKeys.publicKey, Buffer.from(deviceSignature, 'base64')), true);
assert.equal(verify(null, bytes, keys.publicKey, signature), true);
assert.equal(verify(null, windowsServiceControlSigningBytes({ ...grant, serviceName: '其他' }), keys.publicKey, signature), false);
for (const mutation of [{ serviceName: 'bad*' }, { serviceName: 'bad\ud800' }, { action: 'delete' }, { authorization: 'policy-auto' }, { expiresMs: grant.issuedMs + 600001 }, { extra: true }]) {
  assert.throws(() => windowsServiceControlSigningBytes({ ...grant, ...mutation }), { code: 'SERVICE_CONTROL_GRANT_INVALID' });
}
let calls = 0;
const client = createWindowsPrivilegedBrokerClient({ platform: 'win32', pipeExchange: async ({ pipe, request }) => {
  calls++; assert.equal(pipe, 'request');
  if (request.type === 'service.pending') return { version: 2, type: 'service_pending', servicePending: [{ grant, brokerPublicKey: 'fixture', brokerSignature: 'eA==' }], hasMore: false };
  if (request.type === 'service.deny') return { version: 2, type: 'result', requestId: request.requestId, status: 'denied', code: 'DEVICE_DENIED' };
  if (request.type === 'service.approve') return { version: 2, type: 'result', requestId: request.requestId, status: 'executing', code: 'EXECUTION_STARTED' };
  assert.deepEqual(request.serviceControl, grant);
  if (request.type === 'service.propose') return { version: 2, type: 'result', requestId: grant.requestId, status: 'awaiting_device' };
  if (request.type === 'service.review') return { version: 2, type: 'service_review', serviceControl: grant, brokerPublicKey: 'fixture', brokerSignature: 'eA==' };
  assert.equal(request.type, 'service.execute');
  return { type: 'result', version: 2, requestId: grant.requestId, status: 'executing', code: 'EXECUTION_STARTED' };
} });
assert.equal((await client.proposeServiceControl({ grant, signature: signature.toString('base64url') })).status, 'awaiting_device');
assert.equal((await client.pendingServiceControls({ deviceId })).items[0].grant.serviceName, grant.serviceName);
assert.equal((await client.reviewServiceControl({ grant, signature: signature.toString('base64url'), deviceId })).type, 'service_review');
assert.equal((await client.executeServiceControl({ grant, signature: signature.toString('base64url'), deviceId, deviceSignature })).status, 'executing');
assert.equal((await client.approveServiceControl({ requestId: grant.requestId, deviceId, deviceSignature })).status, 'executing');
const denialSignature = sign('sha256', windowsServiceOwnerDenialSigningBytes(grant), ownerKeys.privateKey).toString('base64');
assert.equal((await client.denyServiceControl({ requestId: grant.requestId, deviceId, deviceSignature: denialSignature })).status, 'denied');
assert.equal(verify('sha256', windowsServiceOwnerSigningBytes(grant), ownerKeys.publicKey, Buffer.from(denialSignature, 'base64')), false);
await assert.rejects(client.executeServiceControl({ grant: { ...grant, action: 'delete' }, signature: signature.toString('base64url'), deviceId, deviceSignature }), { code: 'BROKER_REQUEST_INVALID' });
await assert.rejects(client.executeServiceControl({ grant, signature: signature.toString('base64url') }), { code: 'BROKER_REQUEST_INVALID' });
assert.equal(calls, 6);
console.log('windows-service-grant: cross-language signing vector passed');
