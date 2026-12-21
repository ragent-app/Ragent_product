// 可直接启动的 Accounts owner-auth 服务组合入口。
// 生产部署可替换 verifyGoogleCredential/resolveAccount，但默认实现不把
// Google secret 或 token 写入实例，只在 Accounts 侧验证短时 GIS ID token。
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { createJwksHandler, loadOrCreateSigningKeyRing, signAssertionFactory } from './keys.mjs';
import { createAccountsLogger, createAccountsLoggerOptions, sanitizeAccountDeletionUrl } from './log.mjs';
import { createAccountDeletionService } from './account-deletion-service.mjs';
import { ACCOUNT_DELETION_BODY_LIMIT, handleAccountDeletionRoutes } from './account-deletion-routes.mjs';
import { createContentReportStore, handleContentReportRoutes } from './content-reports.mjs';
import { createOwnerAuthBroker } from './owner-auth-broker.mjs';
import { createAccountEntitlementResolver } from './turn-lease-policy.mjs';
import { loadDemoAccountAuth, unavailableRagentAccountAuth } from './demo-credentials.mjs';
import { ensureDefaultRagentAccount } from './default-ragent-account.mjs';
import { handleOwnerAuthRoutes } from './owner-auth-routes.mjs';
import { handleWebSessionRoutes } from './web-session-routes.mjs';
import { deriveAccountOpaqueSecret, deriveWebCsrfSecret, resolveWebSessionCredential } from './web-session-cookie.mjs';
import { issueSignalJoinToken } from '../lib/browser-connection-grant.mjs';
import { createRefreshLeaseBroker } from './refresh-lease-broker.mjs';
import { handleRefreshLeaseRoutes } from './refresh-lease-routes.mjs';
import { createTemporaryPairingBroker } from './temporary-pairing-broker.mjs';
import { createTemporaryClaimCipher, readTemporaryClaimKeyRing } from './temporary-pairing-cipher.mjs';
import { handleTemporaryPairingRoutes } from './temporary-pairing-routes.mjs';
import { createTemporaryControlBroker } from './temporary-control-broker.mjs';
import { handleTemporaryControlRoutes } from './temporary-control-routes.mjs';
import { createAccountPairingBroker } from './account-pairing-broker.mjs';
import { handleAccountPairingRoutes } from './account-pairing-routes.mjs';
import { createPostgresStoreFromUrl } from './store/postgres.mjs';
import { factorKeyProvider } from './login-factors.mjs';
import { createAccountsEmailSender } from './email-sender.mjs';
import {
  createPostgresRagentPasswordStore,
  createStoreBackedRagentPasswordStore,
} from './ragent-password-store.mjs';
import { ACCOUNT_ASR_MAX_AUDIO_BYTES } from './asr-audio.mjs';
import { ACCOUNT_ASR_MODEL } from './asr-policy.mjs';
import { createAttachmentRelay } from './attachment-relay.mjs';
import { createAccountAsrPostgresStore } from './asr-postgres-store.mjs';
import { createAccountPushService } from './push-service.mjs';
import { handleAccountPushRoutes } from './push-routes.mjs';
import { createAccountAsrService } from './asr-service.mjs';
import { createOpenAiTranscriber } from './asr-openai.mjs';
import { buildHarnessPolicyDocument } from '../lib/harness-policy.mjs';
import {
  createGoogleIdTokenVerifier as createNativeGoogleIdTokenVerifier,
  resolveGoogleNativeServerClientIds,
} from '../lib/google-id-token.mjs';
import { readFile as readPolicyFile } from 'node:fs/promises';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}
function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}
function unb64(value) {
  return Buffer.from(
    text(value)
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(text(value).length / 4) * 4, '='),
    'base64',
  );
}
function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

async function writeAtomic(filePath, value, mode = 0o600) {
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, json(value), { mode });
  await rename(tmp, filePath);
}

export function createFileStore(filePath) {
  let queue = Promise.resolve();
  return {
    async ping() {
      await mkdir(dirname(filePath), { recursive: true });
      return true;
    },
    async mutate(mutator) {
      const run = queue.then(async () => {
        let state;
        try {
          state = JSON.parse(await readFile(filePath, 'utf8'));
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
          state = {};
        }
        const result = await mutator(state);
        await writeAtomic(filePath, state);
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

export function createGoogleIdTokenVerifier({
  clientId,
  fetchImpl = globalThis.fetch,
  jwksUrl = GOOGLE_JWKS_URL,
  clock = Date.now,
} = {}) {
  const expectedClientId = text(clientId);
  let cached = null;
  return async ({ idToken, nonce }) => {
    if (!expectedClientId || typeof fetchImpl !== 'function') throw new Error('Google verifier is not configured');
    const parts = text(idToken).split('.');
    if (parts.length !== 3) throw new Error('Invalid Google ID token');
    let header;
    let claims;
    try {
      header = JSON.parse(unb64(parts[0]).toString());
      claims = JSON.parse(unb64(parts[1]).toString());
    } catch {
      throw new Error('Invalid Google ID token');
    }
    if (header.alg !== 'RS256' || !text(header.kid)) throw new Error('Unsupported Google ID token');
    if (!cached || cached.expiresAt <= Date.now()) {
      const response = await fetchImpl(jwksUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Google keys unavailable');
      cached = { keys: await response.json(), expiresAt: Date.now() + 5 * 60 * 1000 };
    }
    const jwk = Array.isArray(cached.keys?.keys) ? cached.keys.keys.find((item) => item.kid === header.kid) : null;
    const valid =
      jwk &&
      verify(
        'RSA-SHA256',
        Buffer.from(`${parts[0]}.${parts[1]}`),
        createPublicKey({ key: jwk, format: 'jwk' }),
        unb64(parts[2]),
      );
    const now = Math.floor(clock() / 1000);
    const iat = Number(claims.iat);
    const exp = Number(claims.exp);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      !valid ||
      !GOOGLE_ISSUERS.has(text(claims.iss)) ||
      !audiences.includes(expectedClientId) ||
      text(claims.nonce) !== text(nonce) ||
      !text(claims.sub) ||
      !Number.isFinite(iat) ||
      iat > now + 5 * 60 ||
      !Number.isFinite(exp) ||
      exp <= now ||
      exp - iat > 24 * 60 * 60
    ) {
      throw new Error('Google ID token rejected');
    }
    return { providerSubject: text(claims.sub), email: text(claims.email), name: text(claims.name) };
  };
}

function createAccountResolver() {
  return async ({ draft, googleIdentity }) => {
    if (!Array.isArray(draft.accounts)) draft.accounts = [];
    const subject = text(googleIdentity?.providerSubject);
    if (!subject) return null;
    let account = draft.accounts.find((item) => item.provider === 'google' && item.providerSubject === subject);
    if (!account) {
      account = {
        accountId: `acct_google_${sha256(subject).slice(0, 32)}`,
        provider: 'google',
        providerSubject: subject,
        createdAt: new Date().toISOString(),
      };
      draft.accounts.push(account);
    }
    return account;
  };
}

export async function createAccountsServer({
  dataFile,
  publicBaseUrl,
  googleWebClientId,
  signingKeyFile,
  turnBrokerSigningKeyFile,
  store,
  verifyGoogleCredential,
  verifyNativeGoogleCredential,
  resolveAccount = createAccountResolver(),
  fetchImpl = globalThis.fetch,
  allowInsecurePublicBaseUrl = false,
  audit = () => {},
  clock = Date.now,
  harnessPolicyFile = '',
  temporaryPairingKeyFile = '',
  temporaryPairingKeyRing,
  demoAccountPolicyFile = '',
  defaultRagentAccountUnavailable = false,
  contentReportFile = '',
  contentReportStore,
  asrService: injectedAsrService,
  asrRepository,
  asrTranscribe,
  asrEnabled: asrEnabledOverride,
  openAiApiKey,
  asrTimeoutMs,
  accountDeletionEnabled = false,
  googleNativeClientIds = resolveGoogleNativeServerClientIds(),
  accountDeletionWorkerIntervalMs = 1000,
  webRemoteEnabled: webRemoteEnabledOverride,
  allowedWebOrigins: allowedWebOriginsOverride,
  emailSender: injectedEmailSender,
  ragentPasswordStore: injectedRagentPasswordStore,
  registrationEnabled: registrationEnabledOverride,
  ragentPasswordLoginEnabled: ragentPasswordLoginEnabledOverride,
} = {}) {
  const keyRing = await loadOrCreateSigningKeyRing(signingKeyFile, { clock });
  const turnKeyFile = turnBrokerSigningKeyFile
    || join(dirname(signingKeyFile || dataFile || '.'), 'turn-broker-signing-key.json');
  const turnBrokerKeyRing = await loadOrCreateSigningKeyRing(turnKeyFile, { clock });
  const stateStore = store || createFileStore(dataFile);
  const emailSender = injectedEmailSender || createAccountsEmailSender({ fetchImpl });
  const ragentPasswordLoginEnabled = ragentPasswordLoginEnabledOverride
    ?? (process.env.RAGENT_ACCOUNTS_PASSWORD_LOGIN_ENABLED !== '0');
  const registrationEnabledFlag = registrationEnabledOverride
    ?? (process.env.RAGENT_ACCOUNTS_REGISTRATION_ENABLED !== '0');
  let ragentPasswordStore = injectedRagentPasswordStore || null;
  let ragentAuthStatus = 'disabled';
  if (!ragentPasswordStore && (ragentPasswordLoginEnabled || registrationEnabledFlag)) {
    ragentPasswordStore = typeof stateStore.ragentPasswordContext === 'function'
      ? createPostgresRagentPasswordStore({ ...stateStore.ragentPasswordContext(), clock })
      : createStoreBackedRagentPasswordStore({ store: stateStore, clock });
  }
  if (ragentPasswordStore) {
    try {
      await ragentPasswordStore.checkReady?.();
      ragentAuthStatus = emailSender.configured ? 'ready' : 'login_only';
    } catch {
      ragentPasswordStore = null;
      ragentAuthStatus = 'unavailable';
      audit({ event: 'ragent_account.store_unavailable', code: 'ragent_auth_store_unavailable' });
    }
  }
  const registrationEnabled = Boolean(registrationEnabledFlag && ragentPasswordStore && emailSender.configured);

  let accountDeletion = null;
  let accountDeletionStatus = 'disabled';
  if (accountDeletionEnabled) {
    const base = new URL(publicBaseUrl);
    const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname);
    if ((base.protocol !== 'https:' && !(allowInsecurePublicBaseUrl && loopback && base.protocol === 'http:'))
      || base.username || base.password || base.search || base.hash) {
      throw new Error('Account deletion requires a fixed HTTPS Accounts base URL');
    }
    try {
      const context = stateStore.accountDeletionContext?.();
      if (!context) throw new Error('PostgreSQL deletion context required');
      const candidate = createAccountDeletionService({ ...context, googleWebClientId,
        nativeGoogleClientIds: googleNativeClientIds, ragentPasswordStore, fetchImpl, clock,
        workerIntervalMs: accountDeletionWorkerIntervalMs, audit });
      await candidate.checkReady();
      accountDeletion = candidate;
      accountDeletionStatus = 'ready';
    } catch {
      accountDeletionStatus = 'unavailable';
      audit({ event: 'account_deletion.store_unavailable', code: 'account_deletion_unavailable' });
    }
  }
  let contentReports = null;
  let contentReportStatus = 'disabled';
  if (contentReportStore || contentReportFile) {
    try {
      contentReports = contentReportStore || await createContentReportStore({ filePath: contentReportFile, clock });
      contentReportStatus = 'ready';
    } catch (error) {
      contentReportStatus = 'unavailable';
      audit({ event: 'content_report.store_unavailable', code: typeof error?.code === 'string'
        && error.code.startsWith('content_report_') ? error.code : 'content_report_store_failed' });
    }
  }
  const verifier =
    verifyGoogleCredential || createGoogleIdTokenVerifier({ clientId: googleWebClientId, fetchImpl, clock });
  // The web verifier and native verifier have different audience contracts.
  // Never reuse an injected web verifier for native credentials; deployments
  // that need custom native validation must inject it explicitly.
  const nativeVerifier = verifyNativeGoogleCredential
    || optionsNativeVerifier(fetchImpl, clock);
  const demoAccountAuth = defaultRagentAccountUnavailable
    ? unavailableRagentAccountAuth() : await loadDemoAccountAuth(demoAccountPolicyFile, { clock });
  const resolveEntitlement = createAccountEntitlementResolver(demoAccountAuth);
  const webRemoteEnabled = webRemoteEnabledOverride ?? (process.env.RAGENT_ACCOUNTS_WEB_REMOTE_ENABLED !== '0');
  const allowedWebOrigins = allowedWebOriginsOverride
    ?? String(process.env.RAGENT_ACCOUNTS_WEB_REMOTE_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const webCsrfSecret = deriveWebCsrfSecret(keyRing);
  const accountsOrigin = new URL(publicBaseUrl).origin;
  const signBrowserSignalJoinToken = ({ roomId, instanceId, clientId, connectionId, nowMs = clock() }) => {
    const activeKey = keyRing?.keys?.[keyRing?.primaryKid];
    if (!activeKey?.privateKey) return null;
    return issueSignalJoinToken({
      privateKey: activeKey.privateKey,
      issuer: accountsOrigin,
      kid: activeKey.kid,
      roomId,
      instanceId,
      clientId,
      connectionId,
      nowMs,
    });
  };
  const broker = createOwnerAuthBroker({
    demoAccountAuth,
    ragentPasswordStore,
    factorKey: factorKeyProvider(signingKeyFile + '.mfa'),
    accountOpaqueSecret: deriveAccountOpaqueSecret(keyRing),
    allowedWebOrigins,
    emailSender,
    registrationEnabled,
    ragentPasswordLoginEnabled,
    resolveEntitlement,
    store: stateStore,
    issuer: accountsOrigin,
    verifyGoogleCredential: verifier,
    verifyNativeGoogleCredential: nativeVerifier,
    resolveAccount,
    signAssertion: signAssertionFactory(keyRing),
    signTurnBrokerCapability: signAssertionFactory(turnBrokerKeyRing),
    signBrowserSignalJoinToken,
    allowInsecureReturnUrl: allowInsecurePublicBaseUrl,
    audit,
    clock,
  });
  let pushService = null;
  const pushEnabled = process.env.RAGENT_ACCOUNTS_PUSH_ENABLED === '1';
  if (pushEnabled && typeof stateStore.accountAsrContext === 'function') {
    try {
      pushService = createAccountPushService({
        ...stateStore.accountAsrContext(),
        authenticateAccount: broker.authenticateAccountAsr,
        encryptionKey: process.env.RAGENT_ACCOUNTS_PUSH_ENCRYPTION_KEY,
        accountFile: process.env.RAGENT_FCM_SERVICE_ACCOUNT_FILE,
        projectId: process.env.RAGENT_FCM_PROJECT_ID,
        fetchImpl,
        clock,
      });
      pushService.start();
    } catch {
      audit({ event: 'account_push.unavailable', code: 'push_configuration_unavailable' });
    }
  }
  const asrKey = text(openAiApiKey ?? process.env.OPENAI_API_KEY);
  const asrEnabled = (asrEnabledOverride ?? process.env.RAGENT_ACCOUNTS_ASR_ENABLED === '1') && Boolean(asrKey);
  let asrService = injectedAsrService || null;
  let asrStatus = asrService ? (asrService.enabled ? 'ready' : 'disabled') : 'unconfigured';
  if (!asrService && typeof stateStore.accountAsrContext === 'function') {
    const repository = asrRepository || createAccountAsrPostgresStore({ ...stateStore.accountAsrContext(), clock });
    const transcribe = asrTranscribe || (asrKey ? createOpenAiTranscriber({
      apiKey: asrKey,
      fetchImpl,
      modelId: ACCOUNT_ASR_MODEL,
      timeoutMs: Number(asrTimeoutMs ?? process.env.RAGENT_ACCOUNTS_ASR_TIMEOUT_MS) || 30_000,
    }) : undefined);
    asrService = createAccountAsrService({ authenticateAccount: broker.authenticateAccountAsr,
      repository, transcribe, enabled: asrEnabled, env: process.env, clock, audit });
  }
  if (asrService) {
    try {
      await asrService.checkReady?.();
      asrService.startMaintenance?.();
      asrStatus = asrService.enabled ? 'ready' : asrKey ? 'disabled' : 'unconfigured';
    } catch (error) {
      asrStatus = 'unavailable';
      audit({ event: 'account_asr.store_unavailable', code: typeof error?.code === 'string'
        ? error.code : 'asr_schema_unavailable' });
    }
  }
  const jwks = createJwksHandler(keyRing, { clock });
  const turnBrokerJwks = createJwksHandler(turnBrokerKeyRing, { clock });
  const refreshLeaseBroker = createRefreshLeaseBroker({ store: stateStore, clock, audit });
  const temporaryKeys = temporaryPairingKeyRing || (temporaryPairingKeyFile
    ? await readTemporaryClaimKeyRing(temporaryPairingKeyFile) : null);
  if (temporaryKeys) {
    const base = new URL(publicBaseUrl);
    if ((base.protocol !== 'https:' && !(allowInsecurePublicBaseUrl && base.protocol === 'http:'))
      || base.username || base.password || base.search || base.hash) {
      throw new Error('Temporary pairing requires a fixed HTTPS Accounts base URL');
    }
  }
  const temporaryBroker = temporaryKeys ? createTemporaryPairingBroker({
    resolveEntitlement,
    store: stateStore, cipher: createTemporaryClaimCipher(temporaryKeys), clock,
    issuer: new URL(publicBaseUrl).origin, signTurnBrokerCapability: signAssertionFactory(turnBrokerKeyRing),
  }) : null;
  const temporaryControlBroker = temporaryKeys ? createTemporaryControlBroker({
    resolveEntitlement,
    store: stateStore, cipher: createTemporaryClaimCipher(temporaryKeys), clock,
    issuer: new URL(publicBaseUrl).origin, signTurnBrokerCapability: signAssertionFactory(turnBrokerKeyRing),
  }) : null;
  const accountPairingBroker = temporaryKeys ? createAccountPairingBroker({
    store: stateStore, cipher: createTemporaryClaimCipher(temporaryKeys), clock,
    issueSession: broker.completeDelegatedAccountSessionInTransaction,
  }) : null;
  const handler = async (req, res) => {
    const url = new URL(req.url || '/', publicBaseUrl);
    const basePath = new URL(publicBaseUrl).pathname.replace(/\/+$/, '');
    const isPath = (path) => url.pathname === path || (basePath && url.pathname === `${basePath}${path}`);
    if (isPath('/.well-known/jwks.json') && req.method === 'GET') return jwks(req, res);
    if (isPath('/.well-known/turn-broker-jwks.json') && req.method === 'GET') return turnBrokerJwks(req, res);
    if (isPath('/v1/harness-policy') && req.method === 'GET') {
      let overrides = {};
      if (harnessPolicyFile) {
        try { overrides = JSON.parse(await readPolicyFile(harnessPolicyFile, 'utf8')); } catch (error) {
          if (error?.code !== 'ENOENT') audit({ event: 'harness_policy.read_failed', message: String(error?.message || error).slice(0, 240) });
        }
      }
      const stats = harnessPolicyFile ? await import('node:fs/promises').then((fs) => fs.stat(harnessPolicyFile).catch(() => null)) : null;
      const updatedAt = stats?.mtime?.toISOString?.() || '';
      const policy = buildHarnessPolicyDocument(overrides?.policies || overrides, { updatedAt });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, max-age=0',
        'ETag': `"${policy.revision}:${updatedAt || 'builtin'}"`,
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(policy));
      return true;
    }
    // handleOwnerAuthRoutes 在内部剥掉 publicBaseUrl 路径前缀，
    // handleRefreshLeaseRoutes 没有 publicBaseUrl 上下文，所以这里先剥前缀。
    const rawPathname = `${url.pathname}${url.search}`;
    const strippedPathname =
      basePath && basePath !== '/' && url.pathname.startsWith(`${basePath}/`)
        ? `${url.pathname.slice(basePath.length)}${url.search}`
        : rawPathname;
    if (await handleContentReportRoutes({ req, res, pathname: strippedPathname, store: contentReports })) return true;
    if (await handleAccountDeletionRoutes({ req, res, pathname: strippedPathname, service: accountDeletion, publicBaseUrl })) return true;
    if (await handleTemporaryPairingRoutes({ req, res, pathname: strippedPathname, broker: temporaryBroker })) return true;
    if (await handleTemporaryControlRoutes({ req, res, pathname: strippedPathname, broker: temporaryControlBroker })) return true;
    if (await handleAccountPairingRoutes({ req, res, pathname: strippedPathname, broker: accountPairingBroker })) return true;
    if (await handleAccountPushRoutes({ req, res, pathname: strippedPathname, service: pushService })) return true;
    const handledByLeases = await handleRefreshLeaseRoutes({
      req,
      res,
      pathname: strippedPathname,
      broker: refreshLeaseBroker,
      audit,
    });
    if (handledByLeases) return true;
    if (await handleWebSessionRoutes({
      req,
      res,
      pathname: rawPathname,
      broker,
      publicBaseUrl,
      allowedWebOrigins,
      googleWebClientId,
      webCsrfSecret,
      webRemoteEnabled,
      allowInsecurePublicBaseUrl,
      audit,
    })) return true;
    return handleOwnerAuthRoutes({
      req,
      res,
      pathname: rawPathname,
      broker,
      publicBaseUrl,
      allowedWebOrigins,
      googleWebClientId,
      webCsrfSecret,
      webRemoteEnabled,
      allowInsecurePublicBaseUrl,
      audit,
    });
  };
  return {
    handler,
    broker,
    store: stateStore,
    webCsrfSecret,
    webRemoteEnabled,
    allowedWebOrigins,
    temporaryBroker,
    temporaryControlBroker,
    accountPairingBroker,
    pushService,
    pushEnabled,
    contentReports,
    contentReportStatus,
    accountDeletion,
    accountDeletionStatus,
    ragentAuthStatus,
    asrService,
    asrStatus,
    keyRecord: keyRing,
    turnBrokerKeyRecord: turnBrokerKeyRing,
  };
}

function optionsNativeVerifier(fetchImpl, clock) {
  const clientIds = resolveGoogleNativeServerClientIds();
  return createNativeGoogleIdTokenVerifier({ clientIds, fetchImpl, clock });
}

// 限流上限解析：options.rateLimit 显式配置优先，其次是环境变量，最后是默认值。
// 独立导出便于契约测试，也方便部署侧只通过 /etc/ragent/accounts.env 调整。
export function resolveAccountsRateLimits({ options = {}, env = process.env } = {}) {
  const positiveInt = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  };
  return {
    getMax: options.max ?? positiveInt(env.RAGENT_ACCOUNTS_RATE_LIMIT_GET_MAX) ?? 60,
    postMax: options.postMax ?? positiveInt(env.RAGENT_ACCOUNTS_RATE_LIMIT_POST_MAX) ?? 60,
    // One instance refreshes its signed proof every 10 seconds. Allow a
    // shared NAT substantially more than ten instances without letting
    // unauthenticated requests run unbounded.
    authorityMax: options.authorityMax ?? positiveInt(env.RAGENT_ACCOUNTS_RATE_LIMIT_AUTHORITY_MAX) ?? 600,
  };
}

// Signed instance operations can be frequent when several computers share a
// network address. Keep their bounded allowance separate from login and other
// account-control requests; the handlers still verify every instance proof.
export function accountsInstanceSyncRateBucket(url, body, basePath = '') {
  let path = String(url || '').split(/[?#]/, 1)[0];
  if (basePath && basePath !== '/' && path.startsWith(`${basePath}/`)) path = path.slice(basePath.length);
  if (path === '/v1/owner-auth/provider-sync/authorize'
    || /^\/v1\/owner-auth\/sync\/catalog\/[^/]+$/.test(path)
    || /^\/v1\/owner-auth\/devices\/[^/]+$/.test(path)
    || path === '/v1/owner-auth/turn/connections/reserve'
    || path === '/v1/owner-auth/turn/connections/release') return 'instance-sync';
  return '';
}

export async function startAccountsServer(options = {}) {
  const databaseUrl = options.databaseUrl || process.env.RAGENT_ACCOUNTS_DATABASE_URL || '';
  const auditLogger = createAccountsLogger({ level: process.env.RAGENT_ACCOUNTS_LOG_LEVEL || 'info' });
  const serverOptions = {
    dataFile:
      options.dataFile ||
      process.env.RAGENT_ACCOUNTS_DATA_FILE ||
      join(process.env.RAGENT_ACCOUNTS_DATA_DIR || '.', 'accounts.json'),
    publicBaseUrl:
      options.publicBaseUrl || process.env.RAGENT_ACCOUNTS_PUBLIC_BASE_URL || 'https://accounts.ragent.example',
    googleWebClientId: options.googleWebClientId || process.env.RAGENT_GOOGLE_WEB_CLIENT_ID || '',
    signingKeyFile:
      options.signingKeyFile ||
      process.env.RAGENT_ACCOUNTS_SIGNING_KEY_FILE ||
      join(process.env.RAGENT_ACCOUNTS_DATA_DIR || '.', 'signing-key.json'),
    turnBrokerSigningKeyFile:
      options.turnBrokerSigningKeyFile ||
      process.env.RAGENT_ACCOUNTS_TURN_BROKER_SIGNING_KEY_FILE ||
      join(process.env.RAGENT_ACCOUNTS_DATA_DIR || '.', 'turn-broker-signing-key.json'),
    harnessPolicyFile:
      options.harnessPolicyFile ||
      process.env.RAGENT_HARNESS_POLICY_FILE ||
      join(process.env.RAGENT_ACCOUNTS_DATA_DIR || '.', 'harness-policy.json'),
    temporaryPairingKeyFile: options.temporaryPairingKeyFile || process.env.RAGENT_TEMPORARY_PAIRING_KEY_FILE || '',
    demoAccountPolicyFile: options.demoAccountPolicyFile || process.env.RAGENT_DEMO_ACCOUNT_POLICY_FILE || '',
    contentReportFile: options.contentReportFile || process.env.RAGENT_ACCOUNTS_CONTENT_REPORT_FILE || '',
    accountDeletionEnabled: process.env.RAGENT_ACCOUNTS_ACCOUNT_DELETION_ENABLED === '1',
    audit: (fields) => auditLogger.info(fields),
    ...options,
    store: options.store || (databaseUrl ? createPostgresStoreFromUrl(databaseUrl, {
      enableScopedRendezvousResult: options.enableScopedRendezvousResult ??
        (process.env.RAGENT_ACCOUNTS_SCOPED_RENDEZVOUS_RESULT === '1'),
      enableScopedRendezvousCreation: options.enableScopedRendezvousCreation ??
        (process.env.RAGENT_ACCOUNTS_SCOPED_RENDEZVOUS_CREATION === '1'),
    }) : undefined),
  };
  // A configured legacy policy takes precedence. Otherwise create exactly one
  // private, durable first-party account in the service data directory.
  // Initialization failures never block Google sessions or regenerate identity.
  if (!serverOptions.demoAccountPolicyFile) {
    serverOptions.store ||= createFileStore(serverOptions.dataFile);
    try {
      const initialized = await ensureDefaultRagentAccount({ store: serverOptions.store,
        dataDirectory: dirname(serverOptions.dataFile), clock: serverOptions.clock });
      serverOptions.demoAccountPolicyFile = initialized.policyPath;
      serverOptions.defaultRagentAccountUnavailable = initialized.status !== 'configured';
    } catch {
      serverOptions.defaultRagentAccountUnavailable = true;
      auditLogger.warn({ event: 'ragent_account.initialization_unavailable' }, 'Ragent account initialization unavailable');
    }
  }
  const app = await createAccountsServer(serverOptions);
  const fastify = Fastify({
    logger: options.logger || createAccountsLoggerOptions(),
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });
  await fastify.register(rateLimit, { global: true, max: 120, timeWindow: '1 minute' });
  // Disabled until the mobile and instance clients negotiate this capability.
  // The relay itself has no disk spool and never receives an encryption key.
  const attachmentRelay = (options.attachmentRelayEnabled ??
    process.env.RAGENT_ACCOUNTS_ATTACHMENT_RELAY_ENABLED === '1') ? createAttachmentRelay() : null;
  fastify.addHook('preClose', async () => { app.broker.closeRendezvousInboxWaiters(); });
  fastify.addHook('preClose', async () => { attachmentRelay?.close(); });
  fastify.addHook('onClose', async () => {
    await app.accountDeletion?.close();
    await app.asrService?.close?.();
    await app.pushService?.close?.();
  });
  fastify.setErrorHandler((error, request, reply) => {
    const path = String(request.url).split(/[?#]/, 1)[0];
    if (path.includes('/v1/owner-auth/account/asr/')) {
      const status = error.statusCode === 413 ? 413 : error.statusCode === 415 ? 415
        : error.statusCode === 429 ? 429 : error.statusCode === 400 ? 400 : error.statusCode >= 500 ? 503 : 400;
      return reply.code(status).headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer' }).send({ code: status === 413 ? 'asr_audio_too_large'
        : status === 415 ? 'asr_audio_content_type_unsupported' : status === 429 ? 'asr_rate_limited'
          : status === 400 ? 'asr_audio_invalid' : 'asr_unavailable' });
    }
    if (path.includes('/v1/account-deletion/')) {
      const status = error.statusCode === 413 ? 413 : error.statusCode === 415 ? 415
        : error.statusCode === 429 ? 429 : error.statusCode >= 500 ? 503 : 400;
      return reply.code(status).headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer' }).send({ code: status === 413 ? 'account_deletion_too_large'
        : status === 415 ? 'account_deletion_json_required' : status === 429 ? 'account_deletion_rate_limited'
          : status === 503 ? 'account_deletion_unavailable' : 'account_deletion_invalid' });
    }
    reply.send(error);
  });

  fastify.get('/healthz', async () => ({ status: 'ok' }));
  fastify.get('/readyz', async (request, reply) => {
    try {
      if (app.store && typeof app.store.ping === 'function') await app.store.ping();
      if (app.asrStatus === 'unavailable') {
        return reply.code(503).send({ status: 'unavailable', speechRecognition: 'unavailable' });
      }
      if (app.asrStatus === 'ready' && typeof app.asrService?.checkReady === 'function') {
        await app.asrService.checkReady();
      }
      if (app.pushEnabled) {
        if (!app.pushService) return reply.code(503).send({ status: 'unavailable', push: 'unavailable' });
        try {
          await app.pushService.checkReady();
        } catch {
          return reply.code(503).send({ status: 'unavailable', push: 'unavailable' });
        }
      }
      return {
        status: 'ready',
        signingKey: Boolean(app.keyRecord),
        turnBrokerSigningKey: Boolean(app.turnBrokerKeyRecord),
        contentReporting: app.contentReportStatus,
        accountDeletion: app.accountDeletionStatus,
        ragentAuth: app.ragentAuthStatus,
        speechRecognition: app.asrStatus,
        push: app.pushEnabled ? 'ready' : 'disabled',
        ...(app.accountDeletion ? { accountDeletionWorker: app.accountDeletion.workerStatus() } : {}),
      };
    } catch (error) {
      request.log.error({ err: error }, 'readyz failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  const rateLimitOptions = options.rateLimit || {};
  // Keep signed authority refresh, inbox polling and account control in
  // separate per-IP buckets. High-volume pairing and connection recovery must
  // not starve the short-lived authority proofs used by active devices.
  const rateLimits = resolveAccountsRateLimits({ options: rateLimitOptions, env: process.env });
  fastify.log.info({ getMax: rateLimits.getMax, postMax: rateLimits.postMax, authorityMax: rateLimits.authorityMax }, 'accounts rate limits');
  const basePath = new URL(serverOptions.publicBaseUrl).pathname.replace(/\/+$/, '');
  const asrTranscriptionPath = '/v1/owner-auth/account/asr/transcriptions';
  const asrUsagePath = '/v1/owner-auth/account/asr/usage';
  const asrConsentPath = '/v1/owner-auth/account/asr/consent';
  const asrPath = (path) => [...new Set([path, ...(basePath && basePath !== '/' ? [`${basePath}${path}`] : [])])];
  if (attachmentRelay) {
    // Keep the body as a stream. The relay applies its own reservation-bound
    // byte limit and pipeline backpressure; it must never be buffered by Fastify.
    fastify.addContentTypeParser('application/vnd.ragent.attachment-relay',
      (_request, payload, done) => done(null, payload));
    const bearer = request => /^Bearer\s+([A-Za-z0-9_-]+)$/i.exec(request.headers.authorization || '')?.[1] || '';
    const relayAccountCredential = (request, { requireCsrf = false } = {}) => resolveWebSessionCredential(
      { method: request.method, headers: request.headers },
      {
        publicBaseUrl: serverOptions.publicBaseUrl,
        allowedWebOrigins: app.allowedWebOrigins,
        csrfSecret: app.webCsrfSecret,
        webRemoteEnabled: app.webRemoteEnabled,
        requireCsrf,
      },
    ).credential;
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/reservations')) {
      fastify.post(path, { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request, reply) => {
        reply.headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        const body = request.body;
        if (!body || Array.isArray(body) || typeof body !== 'object' ||
            Object.keys(body).length !== 1 || !Number.isSafeInteger(body.sizeBytes)) {
          return reply.code(400).send({ code: 'attachment_relay_invalid' });
        }
        try {
          const account = await app.broker.authenticateAccountAsr({ credential: relayAccountCredential(request, { requireCsrf: true }) });
          return reply.code(201).send(attachmentRelay.reserve(account.accountId, body.sizeBytes));
        } catch (error) {
          const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode : error?.message === 'Relay capacity exhausted' ? 429 : 400;
          return reply.code(status).send({ code: status === 429 ? 'attachment_relay_capacity' : 'attachment_relay_unavailable' });
        }
      });
    }
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/reservations/:id')) {
      fastify.delete(path, { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        reply.headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        if (!/^[a-f0-9]{32}$/.test(request.params.id) || !attachmentRelay.cancel(request.params.id, bearer(request))) {
          return reply.code(404).send();
        }
        return reply.code(204).send();
      });
    }
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/capabilities')) {
      fastify.get(path, { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        reply.headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        try {
          await app.broker.authenticateAccountAsr({ credential: relayAccountCredential(request) });
          return reply.send(attachmentRelay.capabilities());
        } catch (error) {
          return reply.code(error?.statusCode === 401 ? 401 : 403).send({ code: 'attachment_relay_unavailable' });
        }
      });
    }
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/reservations-v2')) {
      fastify.post(path, { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        reply.headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        const body = request.body;
        if (!body || Array.isArray(body) || typeof body !== 'object' ||
            Object.keys(body).sort().join(',') !== 'deadline,epoch,id,readToken,sizeBytes,writeToken') {
          return reply.code(400).send({ code: 'attachment_relay_invalid' });
        }
        try {
          const account = await app.broker.authenticateAccountAsr({ credential: relayAccountCredential(request, { requireCsrf: true }) });
          return reply.code(201).send(attachmentRelay.reserveV2(account.accountId, body));
        } catch (error) {
          const status = error?.message === 'Relay capacity exhausted' ? 429 :
            Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 409;
          return reply.code(status).send({ code: status === 429 ? 'attachment_relay_capacity' : 'attachment_relay_unavailable' });
        }
      });
    }
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/reservations-v2/cancel')) {
      fastify.post(path, { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        reply.headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        const body = request.body;
        if (!body || Array.isArray(body) || typeof body !== 'object' ||
            Object.keys(body).sort().join(',') !== 'deadline,epoch,id,writeToken') {
          return reply.code(400).send({ code: 'attachment_relay_invalid' });
        }
        try {
          const account = await app.broker.authenticateAccountAsr({ credential: relayAccountCredential(request, { requireCsrf: true }) });
          return attachmentRelay.cancelV2(account.accountId, body) ? reply.code(204).send() : reply.code(404).send();
        } catch (error) {
          const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 409;
          return reply.code(status).send({ code: 'attachment_relay_unavailable' });
        }
      });
    }
    for (const path of asrPath('/v1/owner-auth/account/attachment-relay/:id/content')) {
      fastify.put(path, { bodyLimit: 64 * 1024 * 1024,
        config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        if (!/^[a-f0-9]{32}$/.test(request.params.id) ||
            request.headers['content-type'] !== 'application/vnd.ragent.attachment-relay') {
          return reply.code(400).send({ code: 'attachment_relay_invalid' });
        }
        reply.hijack();
        attachmentRelay.attachWriter(request.params.id, bearer(request), request.body, reply.raw,
          request.headers['content-length']);
      });
      fastify.get(path, { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } }, async (request, reply) => {
        if (!/^[a-f0-9]{32}$/.test(request.params.id)) return reply.code(404).send();
        reply.hijack();
        attachmentRelay.attachReader(request.params.id, bearer(request), reply.raw);
      });
    }
  }
  fastify.addContentTypeParser('audio/wav', { parseAs: 'buffer', bodyLimit: ACCOUNT_ASR_MAX_AUDIO_BYTES },
    (_request, body, done) => done(null, body));
  for (const path of asrPath(asrConsentPath)) {
    fastify.post(path, { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request, reply) => {
      reply.headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      if (!app.asrService || app.asrStatus === 'unavailable') {
        return reply.code(503).send({ code: 'asr_unavailable' });
      }
      const body = request.body;
      if (!body || Array.isArray(body) || typeof body !== 'object'
        || Object.keys(body).some((key) => !['action', 'policyVersion'].includes(key))
        || !['accept', 'revoke'].includes(body.action)
        || (body.action === 'accept' && typeof body.policyVersion !== 'string')
        || (body.action === 'revoke' && body.policyVersion !== undefined && typeof body.policyVersion !== 'string')) {
        return reply.code(400).send({ code: 'asr_consent_invalid' });
      }
      const authorization = request.headers.authorization || '';
      const credential = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] || '';
      try {
        const result = await app.asrService.setConsent({ credential, action: body.action,
          policyVersion: body.policyVersion || '' });
        return reply.code(200).send(result);
      } catch (error) {
        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 503;
        const safeStatus = status >= 400 && status <= 599 ? status : 503;
        return reply.code(safeStatus).send({ code: typeof error?.code === 'string' ? error.code : 'asr_unavailable' });
      }
    });
  }
  for (const path of asrPath(asrTranscriptionPath)) {
    fastify.post(path, { bodyLimit: ACCOUNT_ASR_MAX_AUDIO_BYTES,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
      reply.headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      if (!/^audio\/wav(?:\s*;|$)/i.test(String(request.headers['content-type'] || ''))) {
        return reply.code(415).send({ code: 'asr_audio_content_type_unsupported' });
      }
      if (!app.asrService || app.asrStatus === 'unavailable' || app.asrStatus === 'unconfigured') {
        return reply.code(503).send({ code: 'asr_unavailable' });
      }
      const authorization = request.headers.authorization || '';
      const credential = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] || '';
      const controller = new AbortController();
      const abortIfDisconnected = () => {
        if (!reply.raw.writableEnded && !controller.signal.aborted) controller.abort();
      };
      request.raw.once('aborted', abortIfDisconnected);
      reply.raw.once('close', abortIfDisconnected);
      try {
        const result = await app.asrService.transcribeAudio({ credential,
          requestId: String(request.headers['idempotency-key'] || ''), audio: request.body, signal: controller.signal });
        return reply.code(200).send(result);
      } catch (error) {
        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 503;
        const safeStatus = status >= 400 && status <= 599 ? status : 503;
        return reply.code(safeStatus).send({ code: typeof error?.code === 'string' ? error.code : 'asr_unavailable' });
      } finally {
        request.raw.off('aborted', abortIfDisconnected);
        reply.raw.off('close', abortIfDisconnected);
      }
    });
  }
  for (const path of asrPath(asrUsagePath)) {
    fastify.get(path, async (request, reply) => {
      reply.headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      // Keep account-scoped usage visible while the provider is disabled or
      // its key has not been provisioned. `available` communicates readiness;
      // the usage endpoint itself remains useful for the Android settings UI.
      if (!app.asrService || app.asrStatus === 'unavailable') {
        return reply.code(503).send({ code: 'asr_unavailable' });
      }
      const authorization = request.headers.authorization || '';
      const credential = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] || '';
      try {
        const result = await app.asrService.getUsage({ credential, period: request.query?.period });
        return reply.code(200).send(result);
      } catch (error) {
        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 503;
        const safeStatus = status >= 400 && status <= 599 ? status : 503;
        return reply.code(safeStatus).send({ code: typeof error?.code === 'string' ? error.code : 'asr_unavailable' });
      }
    });
  }
  const inboxPath = '/v1/owner-auth/rendezvous/inbox';
  const inboxPaths = new Set([inboxPath, ...(basePath && basePath !== '/' ? [`${basePath}${inboxPath}`] : [])]);
  const authorityPath = '/v1/owner-auth/instances/authority';
  const workspaceAuthorityPath = '/v1/owner-auth/instances/workspace-authority';
  const authorityPaths = new Set([authorityPath, workspaceAuthorityPath,
    ...(basePath && basePath !== '/' ? [`${basePath}${authorityPath}`, `${basePath}${workspaceAuthorityPath}`] : [])]);
  const mount = (method, max, path = '/*') =>
    fastify[method](path, { config: { rateLimit: { max: method === 'post' && path === '/*'
      ? request => authorityPaths.has(String(request.url).split(/[?#]/, 1)[0]) || accountsInstanceSyncRateBucket(request.url, request.body, basePath) ? rateLimits.authorityMax : max
      : max, timeWindow: '1 minute',
      ...(method === 'post' && path === '/*' ? { keyGenerator: request => JSON.stringify([
        request.ip, inboxPaths.has(String(request.url).split(/[?#]/, 1)[0]) ? 'rendezvous-inbox'
          : accountsInstanceSyncRateBucket(request.url, request.body, basePath) ||
          (authorityPaths.has(String(request.url).split(/[?#]/, 1)[0]) ? 'binding-authority' : 'account-control'),
      ]) } : {}),
    } },
      ...(path.includes('/v1/account-deletion/') ? { bodyLimit: ACCOUNT_DELETION_BODY_LIMIT } : {}) }, async (request, reply) => {
      reply.hijack();
      const res = reply.raw;
      const startedAt = process.hrtime.bigint();
      try {
        // Fastify 已消费 raw 请求体，这里用解析后的 body 重建可读流，
        // 并保留原始 headers/method/url 供 owner-auth handler 使用。
        const req = Readable.from([Buffer.from(JSON.stringify(request.body ?? {}))]);
        req.headers = request.raw.headers;
        req.method = request.raw.method;
        req.url = request.raw.url;
        const handled = await app.handler(req, res);
        if (!handled && !res.writableEnded) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not found' }));
        }
      } catch (error) {
        request.log.error({ err: error, path: sanitizeAccountDeletionUrl(request.url) }, 'owner-auth handler failed');
        if (!res.headersSent) {
          res.writeHead(error.statusCode || 500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Accounts service failure' }));
        }
      } finally {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        request.log.info({ path: request.url, statusCode: res.statusCode || 0, durationMs }, 'owner-auth handled');
      }
    });
  mount('get', rateLimits.getMax);
  mount('post', rateLimits.postMax);
  const deletionPaths = new Set(['/v1/account-deletion/*',
    `${new URL(serverOptions.publicBaseUrl).pathname.replace(/\/+$/, '')}/v1/account-deletion/*`]);
  for (const method of ['post', 'put', 'patch', 'delete', 'options']) {
    for (const path of deletionPaths) mount(method, rateLimits.postMax, path);
  }
  fastify.addHook('preClose', async () => { app.broker.closeRendezvousResultWaiters(); });

  const port = Number(options.port ?? process.env.PORT ?? 7700);
  const host = options.host || process.env.RAGENT_ACCOUNTS_HOST || '127.0.0.1';
  await fastify.listen({ port, host });
  app.accountDeletion?.startWorker();
  return {
    ...app,
    server: fastify.server,
    fastify,
    async close() {
      await fastify.close();
      app.contentReports?.close();
      if (app.store && typeof app.store.close === 'function') await app.store.close();
    },
  };
}

const isMainModule = process.argv[1]
  ? await realpath(process.argv[1]).then((entryPath) => import.meta.url === pathToFileURL(entryPath).href).catch(() => false)
  : false;

if (isMainModule) {
  const instance = await startAccountsServer();
  console.log(
    `Accounts owner-auth server listening on ${process.env.RAGENT_ACCOUNTS_HOST || '127.0.0.1'}:${process.env.PORT || 7700}`,
  );
  const shutdown = async (signal) => {
    console.log(`accounts: received ${signal}, shutting down`);
    await instance.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
