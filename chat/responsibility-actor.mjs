import { createHash } from 'node:crypto';
import { hasValidInstanceOwnerCredential } from '../lib/auth.mjs';
import { loadInstanceIdentity } from '../lib/instance-identity.mjs';
import { getOwnerAccountBinding } from '../lib/owner-account-auth.mjs';
import { authorizeDeviceBinding } from '../lib/binding-authority-runtime.mjs';

// Map only authenticated instance-owner credentials to the server's stable
// principal. Device identity is not itself an account identity.
export async function inspectResponsibilityActor(req,authSession) {
  const owner=String(process.env.RAGENT_FACTORY_SCHEDULER_OWNER_ID||'').trim();
  if(!owner) return {actor:null,reason:'namespace_unavailable'};
  return inspectOwner(req, authSession, owner);
}

// A standalone host has no Factory namespace. Authorize only its own assistant
// inbox, never general responsibility operations or a client-supplied identity.
export async function inspectAssistantActor(req, authSession) {
  if (authSession?.role !== 'owner' || authSession.workspaceAccess ||
      ['run_capability', 'target_runtime_gateway', 'temporary_device', 'provisional_device'].includes(authSession.principalKind)) {
    return { actor: null, reason: 'owner_session_unavailable' };
  }
  const owner = String(process.env.RAGENT_FACTORY_SCHEDULER_OWNER_ID || '').trim();
  const verified = await inspectOwner(req, authSession, '');
  if (!owner || !verified.actor) return verified;
  // Factory responsibilities keep their own principal. The private assistant
  // remains scoped to this binding even after a host is reassigned.
  return { actor: { kind: 'user', role: 'owner', principalId: owner,
    assistantPrincipalId: verified.actor.principalId } };
}

async function verifiedOwner(owner, accountId = '') {
  if (owner) return { actor: { kind: 'user', role: 'owner', principalId: owner } };
  const identity = await loadInstanceIdentity().catch(() => null);
  if (!identity?.instanceId) return { actor: null, reason: 'namespace_unavailable' };
  const scope = createHash('sha256').update(JSON.stringify([identity.instanceId, accountId || null])).digest('hex');
  return { actor: { kind: 'user', role: 'owner', principalId: 'assistant:' + scope, assistantHomeOnly: true } };
}

async function inspectOwner(req, authSession, owner) {
  if(hasValidInstanceOwnerCredential(req)) return verifiedOwner(owner);
  if(authSession?.role!=='owner'||authSession?.workspaceAccess) return {actor:null,reason:'owner_session_unavailable'};
  const device=authSession.principalKind==='trusted_device' && req?._bearerAuthSession?.principalKind==='trusted_device';
  const accountCookie=['google_accounts','google_accounts_poll'].includes(authSession.authMethod) && !req?._bearerAuthSession;
  if(!device&&!accountCookie) return {actor:null,reason:'authentication_method_unavailable'};
  try {
    const binding=await getOwnerAccountBinding();
    if(!binding?.accountId) return {actor:null,reason:'owner_binding_unavailable'};
    if(!authSession.accountId || binding.accountId!==authSession.accountId)
      return {actor:null,reason:'account_binding_mismatch'};
    const authority=await authorizeDeviceBinding(authSession,device?{credential:true,tokenRevision:authSession.bindingAuthorityRevision}:{});
    if(authority?.accountId!==binding.accountId) return {actor:null,reason:'authority_unavailable'};
  } catch { return {actor:null,reason:'authority_unavailable'}; }
  return verifiedOwner(owner, authSession.accountId);
}

export async function resolveResponsibilityActor(req,authSession) {
  return (await inspectResponsibilityActor(req,authSession)).actor;
}
