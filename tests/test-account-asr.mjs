#!/usr/bin/env node
import assert from 'node:assert/strict';
import http from 'node:http';
import { createOpenAiTranscriber } from '../accounts/asr-openai.mjs';
import { ACCOUNT_ASR_MAX_AUDIO_BYTES, inspectAccountAsrWav } from '../accounts/asr-audio.mjs';
import { accountAsrPeriodStart, accountAsrUtcDayStart, DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD,
  estimateAccountAsrCostMicroUsd, resolveAccountAsrGlobalBudget, resolveAccountAsrLimits,
  ACCOUNT_ASR_CONSENT_POLICY_VERSION } from '../accounts/asr-policy.mjs';
import { createAccountAsrService } from '../accounts/asr-service.mjs';
import { createAccountAsrPostgresStore } from '../accounts/asr-postgres-store.mjs';
import { startAccountsServer } from '../accounts/server.mjs';
import { computeWebCsrfToken } from '../accounts/web-session-cookie.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function wav(durationMs = 1000, fill = 0) {
  const pcm = Buffer.alloc(durationMs * 32, fill);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(16_000, 24); header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

class MemoryRepository {
  constructor() { this.requests = new Map(); this.usage = new Map(); this.consents = new Map(); }
  usageKey(accountId, periodStart) { return `${accountId}:${periodStart}`; }
  async reserve(input) {
    const usageKey = this.usageKey(input.accountId, input.periodStart);
    const usage = this.usage.get(usageKey) || { usedMs: 0, reservedMs: 0, providerCostMicroUsd: 0, requestCount: 0 };
    this.usage.set(usageKey, usage);
    const key = `${input.accountId}:${input.requestId}`;
    const existing = this.requests.get(key);
    if (existing) {
      if (existing.audioSha256 !== input.audioSha256) {
        throw Object.assign(new Error('conflict'), { code: 'asr_idempotency_conflict', statusCode: 409 });
      }
      if (existing.state === 'succeeded') return { kind: 'result_expired' };
      if (existing.state === 'failed') return { kind: 'failed', errorCode: existing.errorCode };
      if (existing.state === 'unknown') return { kind: 'unknown' };
      return { kind: 'pending' };
    }
    const active = [...this.requests.values()].filter((row) => row.accountId === input.accountId
      && ['reserved', 'processing'].includes(row.state)).length;
    if (!input.unlimited && active >= input.maxConcurrent) throw Object.assign(new Error('concurrency'), { code: 'asr_concurrency_limit', statusCode: 429 });
    if (!input.unlimited && usage.usedMs + usage.reservedMs + input.audioDurationMs > input.monthlyLimitMs) {
      throw Object.assign(new Error('quota'), { code: 'asr_monthly_quota_exceeded', statusCode: 429 });
    }
    if (!input.unlimited && Number.isSafeInteger(input.globalDailyBudgetMicroUsd)
      && input.globalDailyBudgetMicroUsd > 0 && input.dayStart) {
      let dailySpentMicroUsd = 0;
      for (const existingRow of this.requests.values()) {
        if (existingRow.dayStart !== input.dayStart) continue;
        if (existingRow.state === 'succeeded') dailySpentMicroUsd += existingRow.providerCostMicroUsd || 0;
        else if (['reserved', 'processing', 'unknown'].includes(existingRow.state)) {
          dailySpentMicroUsd += estimateAccountAsrCostMicroUsd(existingRow.reservedDurationMs);
        }
      }
      if (dailySpentMicroUsd + (input.estimatedCostMicroUsd || 0) > input.globalDailyBudgetMicroUsd) {
        throw Object.assign(
          new Error('Cloud speech recognition has reached its daily service limit. Please try again later.'),
          { code: 'asr_global_daily_budget_exceeded', statusCode: 503 },
        );
      }
    }
    const row = { ...input, reservedDurationMs: input.audioDurationMs, key, state: 'reserved', errorCode: null };
    this.requests.set(key, row); usage.reservedMs += input.audioDurationMs; usage.requestCount += 1;
    return { kind: 'reserved', reservedDurationMs: input.audioDurationMs };
  }
  async markProcessing({ accountId, requestId }) {
    const row = this.requests.get(`${accountId}:${requestId}`);
    if (!row || row.state !== 'reserved') return false;
    row.state = 'processing'; return true;
  }
  async settle(input) {
    const row = this.requests.get(`${input.accountId}:${input.requestId}`);
    const usage = this.usage.get(this.usageKey(input.accountId, input.periodStart));
    if (!row || row.state !== 'processing') throw Object.assign(new Error('state'), { code: 'asr_request_state_conflict', statusCode: 409 });
    row.state = 'succeeded'; row.errorCode = null;
    usage.reservedMs -= row.reservedDurationMs; usage.usedMs += input.billableDurationMs;
    row.reservedDurationMs = 0; row.providerCostMicroUsd = input.costMicroUsd;
    usage.providerCostMicroUsd += input.costMicroUsd;
  }
  async fail(input) {
    const row = this.requests.get(`${input.accountId}:${input.requestId}`);
    const usage = this.usage.get(this.usageKey(input.accountId, input.periodStart));
    if (row && ['reserved', 'processing'].includes(row.state)) {
      row.state = 'failed'; row.errorCode = input.errorCode;
      usage.reservedMs -= row.reservedDurationMs;
      row.reservedDurationMs = 0;
    }
  }
  async markUnknown(input) {
    const row = this.requests.get(`${input.accountId}:${input.requestId}`);
    if (row) { row.state = 'unknown'; row.errorCode = input.errorCode; }
  }
  async getUsage({ accountId, periodStart }) {
    return this.usage.get(this.usageKey(accountId, periodStart))
      || { usedMs: 0, reservedMs: 0, providerCostMicroUsd: 0, requestCount: 0 };
  }
  async getConsent({ accountId }) { return this.consents.get(accountId) || null; }
  async setConsent({ accountId, deviceId, action, policyVersion }) {
    const prior = this.consents.get(accountId);
    if (prior?.action === action && prior.policyVersion === policyVersion) return prior;
    if (action === 'revoked' && !prior) return null;
    const record = { action, policyVersion, deviceId, occurredAt: new Date(Date.UTC(2026, 10, 10)).toISOString() };
    this.consents.set(accountId, record);
    return record;
  }
  async expireStaleReservations() { return 0; }
  async markStaleProcessingUnknown() { return 0; }
  async purgeTerminalRequests() { return 0; }
}

const audio = wav();
const inspected = inspectAccountAsrWav(audio);
assert.equal(inspected.durationMs, 1000);
assert.equal(inspected.dataBytes, 32_000);
assert.throws(() => inspectAccountAsrWav(Buffer.from('not wav')), { code: 'asr_audio_invalid' });
assert.throws(() => inspectAccountAsrWav(wav(499)), { code: 'asr_audio_too_short' });
assert.equal(inspectAccountAsrWav(wav(500)).durationMs, 500);
assert.equal(inspectAccountAsrWav(wav(20_000)).durationMs, 20_000);
assert.throws(() => inspectAccountAsrWav(wav(20_001)), { code: 'asr_audio_too_long' });
assert.throws(() => inspectAccountAsrWav(wav(21_000)), { code: 'asr_audio_too_long' });
const wrongRate = wav(); wrongRate.writeUInt32LE(8_000, 24);
assert.throws(() => inspectAccountAsrWav(wrongRate), { code: 'asr_audio_format_unsupported' });
assert.equal(ACCOUNT_ASR_MAX_AUDIO_BYTES, 1024 * 1024);
assert.equal(resolveAccountAsrLimits('free', { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '2' }).monthlyLimitMs, 120_000);
assert.equal(resolveAccountAsrLimits('test').unlimited, true);
assert.equal(resolveAccountAsrLimits('free').unlimited, undefined);
assert.equal(estimateAccountAsrCostMicroUsd(1000), 75);
assert.equal(accountAsrPeriodStart(Date.UTC(2026, 10, 10)), '2026-11-01');
assert.equal(DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD, 10_000_000);
assert.deepEqual(resolveAccountAsrGlobalBudget({}), { dailyBudgetMicroUsd: 10_000_000, enforced: true });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '' }),
  { dailyBudgetMicroUsd: 10_000_000, enforced: true });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: 'not-a-number' }),
  { dailyBudgetMicroUsd: 10_000_000, enforced: true });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '-50' }),
  { dailyBudgetMicroUsd: 10_000_000, enforced: true });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '500' }),
  { dailyBudgetMicroUsd: 500, enforced: true });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '0' }),
  { dailyBudgetMicroUsd: null, enforced: false });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: 'unlimited' }),
  { dailyBudgetMicroUsd: null, enforced: false });
assert.deepEqual(resolveAccountAsrGlobalBudget({ RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: ' UNLIMITED ' }),
  { dailyBudgetMicroUsd: null, enforced: false });
assert.equal(accountAsrUtcDayStart(Date.UTC(2026, 10, 10, 23, 59, 59, 999)), '2026-11-10T00:00:00.000Z');
assert.throws(() => accountAsrUtcDayStart('invalid-clock'), TypeError);
assert.throws(() => accountAsrUtcDayStart(null), TypeError);

let providerRequest;
const transcriber = createOpenAiTranscriber({
  apiKey: 'server-key-for-test', modelId: 'gpt-transcribe', baseUrl: 'https://provider.example',
  fetchImpl: async (url, options) => {
    providerRequest = { url: String(url), options };
    return { ok: true, status: 200, json: async () => ({ text: ' 안녕하세요 ', language: 'ko' }) };
  },
});
const providerResult = await transcriber(audio, { requestId: 'openai-request-test-1234' });
assert.deepEqual(providerResult, { text: '안녕하세요', languageCode: 'ko' });
assert.equal(providerRequest.options.headers.Authorization, 'Bearer server-key-for-test');
assert.equal(providerRequest.options.headers['X-Client-Request-Id'], 'openai-request-test-1234');
assert.equal(providerRequest.options.redirect, 'error', 'provider redirects must not receive the server key');
assert.equal(providerRequest.options.body.get('model'), 'gpt-transcribe');
assert.equal(providerRequest.options.body.get('language'), null, 'OpenAI should auto-detect the language');
assert.equal(providerRequest.url, 'https://provider.example/v1/audio/transcriptions');
assert.equal(providerRequest.options.body.get('file').type, 'audio/wav');
assert.equal(providerRequest.options.signal instanceof AbortSignal, true, 'provider calls need a bounded cancellation signal');
const rejectedProvider = createOpenAiTranscriber({ apiKey: 'test', baseUrl: 'https://provider.example',
  fetchImpl: async () => ({ ok: false, status: 503, body: { cancel: async () => {} } }) });
await assert.rejects(() => rejectedProvider(audio), { code: 'asr_provider_outcome_unknown', statusCode: 503,
  definitelyNotProcessed: false });
const rejectedAudioProvider = createOpenAiTranscriber({ apiKey: 'test', baseUrl: 'https://provider.example',
  fetchImpl: async () => ({ ok: false, status: 422, body: { cancel: async () => {} } }) });
await assert.rejects(() => rejectedAudioProvider(audio), { code: 'asr_provider_rejected_audio', statusCode: 502,
  definitelyNotProcessed: true });
const oversizedProviderResponse = createOpenAiTranscriber({ apiKey: 'test', baseUrl: 'https://provider.example',
  fetchImpl: async () => ({ ok: true, status: 200,
    body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(256 * 1024 + 1)); controller.close(); } }) }) });
await assert.rejects(() => oversizedProviderResponse(audio), { code: 'asr_provider_invalid_response', statusCode: 502 });

// Keep the ASR repository tenant-safe and free of aggregate/request lock-order
// inversions that can deadlock an idempotent retry against settlement.
const postgresCalls = [];
let postgresConsentRow = null;
const postgresClient = {
  async query(sql, params = []) {
    const normalized = String(sql).replace(/\s+/g, ' ').trim();
    postgresCalls.push({ sql: normalized, params });
    if (normalized.includes('select used_audio_ms, reserved_audio_ms from account_asr_usage')) {
      return { rows: [{ used_audio_ms: '0', reserved_audio_ms: '0' }] };
    }
    if (normalized.includes('select state, audio_sha256, audio_duration_ms')) return { rows: [] };
    if (normalized.includes('select count(*)::int as count')) return { rows: [{ count: 0 }] };
    if (normalized.includes('select account_id from account_asr_usage') && normalized.includes('for update')) {
      return { rows: [{ account_id: 'acct_pg_test' }] };
    }
    if (normalized.includes('select reserved_duration_ms, period_start::text as period_start from account_asr_requests')) {
      return { rows: [{ reserved_duration_ms: '1000', period_start: '2026-11-01' }] };
    }
    if (normalized.includes('select action, policy_version, occurred_at from account_asr_consent_events')) {
      return { rows: postgresConsentRow ? [postgresConsentRow] : [] };
    }
    if (normalized.startsWith('insert into account_asr_consent_events')) {
      postgresConsentRow = { action: params[3], policy_version: params[2], occurred_at: new Date(Date.UTC(2026, 10, 10)) };
      return { rowCount: 1, rows: [postgresConsentRow] };
    }
    if (normalized.includes('select used_audio_ms, reserved_audio_ms, request_count from account_asr_usage')) {
      return { rows: [{ used_audio_ms: '1000', reserved_audio_ms: '0', request_count: '1' }] };
    }
    if (normalized.includes('to_regclass')) return { rows: [{ usage_table: 'account_asr_usage',
      requests_table: 'account_asr_requests', consent_events_table: 'account_asr_consent_events' }] };
    if (normalized.startsWith('update account_asr_requests set state=') || normalized.startsWith('update account_asr_usage set')) {
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 1, rows: [] };
  },
  release() {},
};
const pgStore = createAccountAsrPostgresStore({ pool: { connect: async () => postgresClient }, schema: 'tenant_asr_test' });
await pgStore.getUsage({ accountId: 'acct_pg_test', periodStart: '2026-11-01' });
const usageRead = postgresCalls.findIndex((call) => call.sql.includes('select used_audio_ms, reserved_audio_ms, request_count from account_asr_usage'));
assert.equal(postgresCalls[0].sql, 'begin');
assert.equal(postgresCalls[1].params[1], 'tenant_asr_test');
assert.ok(postgresCalls[1].sql.includes('set_config'));
assert.ok(postgresCalls.findIndex((call) => call.sql === 'commit') > usageRead,
  'the tenant query must commit after search_path is established');

postgresCalls.length = 0;
await pgStore.reserve({ accountId: 'acct_pg_test', deviceId: 'adev_pg_test', requestId: 'pg-request-1234567890',
  periodStart: '2026-11-01', audioSha256: 'a'.repeat(64), audioBytes: 32_044, audioDurationMs: 1000,
  monthlyLimitMs: 60_000, priceVersion: 'test-price', policyVersion: 'test-policy' });
const reserveUsageLock = postgresCalls.findIndex((call) => call.sql.includes('select used_audio_ms, reserved_audio_ms from account_asr_usage'));
const reserveRequestLock = postgresCalls.findIndex((call) => call.sql.includes('select state, audio_sha256, audio_duration_ms'));
assert.ok(reserveUsageLock >= 0 && reserveUsageLock < reserveRequestLock,
  'reservation must lock account-period usage before the idempotency request');

postgresCalls.length = 0;
await pgStore.settle({ accountId: 'acct_pg_test', requestId: 'pg-request-1234567890', periodStart: '2026-11-01',
  billableDurationMs: 1000, costMicroUsd: 75, latencyMs: 120, languageCode: 'en' });
const settleUsageLock = postgresCalls.findIndex((call) => call.sql.includes('select account_id from account_asr_usage') && call.sql.includes('for update'));
const settleRequestLock = postgresCalls.findIndex((call) => call.sql.includes('select reserved_duration_ms, period_start::text as period_start from account_asr_requests'));
assert.ok(settleUsageLock >= 0 && settleUsageLock < settleRequestLock,
  'settlement must lock account-period usage before its request');
assert.ok(postgresCalls[settleRequestLock].sql.includes('period_start::text as period_start'),
  'settlement must compare the canonical SQL date text rather than node-postgres Date stringification');

postgresCalls.length = 0;
await pgStore.fail({ accountId: 'acct_pg_test', requestId: 'pg-request-1234567890', periodStart: '2026-11-01', errorCode: 'test' });
const failUsageLock = postgresCalls.findIndex((call) => call.sql.includes('select account_id from account_asr_usage') && call.sql.includes('for update'));
const failRequestLock = postgresCalls.findIndex((call) => call.sql.includes('select reserved_duration_ms, period_start from account_asr_requests'));
assert.ok(failUsageLock >= 0 && failUsageLock < failRequestLock,
  'failure settlement must use the same lock order');

postgresCalls.length = 0;
const pgAccepted = await pgStore.setConsent({ accountId: 'acct_pg_test', deviceId: 'adev_pg_test',
  action: 'accepted', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
assert.equal(pgAccepted.action, 'accepted');
const consentLock = postgresCalls.findIndex((call) => call.sql.includes('pg_advisory_xact_lock'));
const consentRead = postgresCalls.findIndex((call) => call.sql.includes('select action, policy_version, occurred_at'));
const consentInsert = postgresCalls.findIndex((call) => call.sql.startsWith('insert into account_asr_consent_events'));
assert.ok(consentLock >= 0 && consentLock < consentRead && consentRead < consentInsert,
  'consent mutations must serialize before reading and appending account history');
await pgStore.setConsent({ accountId: 'acct_pg_test', deviceId: 'adev_pg_test',
  action: 'accepted', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
assert.equal(postgresCalls.filter((call) => call.sql.startsWith('insert into account_asr_consent_events')).length, 1,
  'repeated acceptance of the same policy must be idempotent');
const pgRevoked = await pgStore.setConsent({ accountId: 'acct_pg_test', deviceId: 'adev_pg_test',
  action: 'revoked', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
assert.equal(pgRevoked.action, 'revoked');
assert.equal((await pgStore.getConsent({ accountId: 'acct_pg_test' })).action, 'revoked');
postgresCalls.length = 0;
await pgStore.purgeExpiredConsents();
assert.ok(postgresCalls.some((call) => call.sql.includes('retain_until <= now()')),
  'consent events may be deleted only after their five-year retention deadline');
await pgStore.checkReady();
assert.ok(postgresCalls.some((call) => call.sql.includes("to_regclass('account_asr_consent_events')")),
  'ASR readiness requires the consent evidence schema');

const repository = new MemoryRepository();
const auditEvents = [];
let providerCalls = 0;
let providerRequestId;
const credential = `rac_${'x'.repeat(40)}`;
const unlimitedRepository = new MemoryRepository();
await unlimitedRepository.setConsent({ accountId: 'acct_special', deviceId: 'adev_special',
  action: 'accepted', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
unlimitedRepository.usage.set('acct_special:2026-11-01',
  { usedMs: 120_000, reservedMs: 0, providerCostMicroUsd: 0, requestCount: 0 });
for (let i = 0; i < 2; i++) unlimitedRepository.requests.set(`pending-${i}`,
  { accountId: 'acct_special', state: 'processing' });
const unlimitedService = createAccountAsrService({
  authenticateAccount: async () => ({ accountId: 'acct_special', deviceId: 'adev_special', plan: 'test' }),
  repository: unlimitedRepository, transcribe: async () => ({ text: 'ok' }), enabled: true,
  clock: () => Date.UTC(2026, 10, 10),
});
assert.equal((await unlimitedService.transcribeAudio({ credential, requestId: 'unlimited-request-1234', audio })).text, 'ok');
assert.equal(unlimitedRepository.requests.get('acct_special:unlimited-request-1234').unlimited, true);
const priorConsentRepository = new MemoryRepository();
await priorConsentRepository.setConsent({ accountId: 'acct_prior_consent', deviceId: 'adev_prior_consent',
  action: 'accepted', policyVersion: 'account-asr-third-party-processing-v1' });
let priorConsentProviderCalls = 0;
const priorConsentService = createAccountAsrService({
  authenticateAccount: async () => ({ accountId: 'acct_prior_consent', deviceId: 'adev_prior_consent', plan: 'free' }),
  repository: priorConsentRepository,
  transcribe: async () => { priorConsentProviderCalls += 1; return { text: 'must not run' }; },
  enabled: true,
  env: { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '1' },
  clock: () => Date.UTC(2026, 10, 10),
});
await assert.rejects(() => priorConsentService.transcribeAudio({ credential,
  requestId: 'prior-consent-request-1234', audio }), { code: 'asr_consent_required', statusCode: 403 });
assert.equal(priorConsentProviderCalls, 0, 'v1 acceptance cannot authorize the current v3 disclosure');
const elevenLabsConsentRepository = new MemoryRepository();
await elevenLabsConsentRepository.setConsent({ accountId: 'acct_elevenlabs_consent', deviceId: 'adev_old_provider',
  action: 'accepted', policyVersion: 'account-asr-third-party-processing-v2' });
let elevenLabsConsentProviderCalls = 0;
const elevenLabsConsentService = createAccountAsrService({
  authenticateAccount: async () => ({ accountId: 'acct_elevenlabs_consent', deviceId: 'adev_old_provider', plan: 'free' }),
  repository: elevenLabsConsentRepository,
  transcribe: async () => { elevenLabsConsentProviderCalls += 1; return { text: 'must not run' }; },
  enabled: true,
  env: { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '1' },
  clock: () => Date.UTC(2026, 10, 10),
});
await assert.rejects(() => elevenLabsConsentService.transcribeAudio({ credential,
  requestId: 'old-provider-consent-1234', audio }), { code: 'asr_consent_required', statusCode: 403 });
assert.equal(elevenLabsConsentProviderCalls, 0, 'the old ElevenLabs acceptance cannot authorize an OpenAI upload');
const asrService = createAccountAsrService({
  authenticateAccount: async ({ credential: presented }) => {
    if (presented !== credential) throw Object.assign(new Error('auth'), { code: 'owner_auth_account_credential_invalid', statusCode: 401 });
    return { accountId: 'acct_asr_test', deviceId: 'adev_asr_test', plan: 'free' };
  },
  repository,
  transcribe: async (_audio, { requestId: suppliedRequestId } = {}) => {
    providerCalls += 1; providerRequestId = suppliedRequestId; return { text: '测试语音', languageCode: 'zh' };
  },
  enabled: true,
  env: { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '1' },
  clock: () => Date.UTC(2026, 10, 10),
  audit: (event) => auditEvents.push(event),
});
const requestId = '2a596b38-4340-4de6-bff6-9b6538944c4f';
await assert.rejects(() => asrService.transcribeAudio({ credential, requestId, audio }),
  { code: 'asr_consent_required', statusCode: 403 });
await assert.rejects(() => asrService.setConsent({ credential, action: 'accept', policyVersion: 'old-policy' }),
  { code: 'asr_consent_policy_invalid', statusCode: 400 });
const acceptedConsent = await asrService.setConsent({ credential, action: 'accept',
  policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
assert.equal(acceptedConsent.consent.granted, true);
assert.equal(acceptedConsent.policyVersion, ACCOUNT_ASR_CONSENT_POLICY_VERSION);
const result = await asrService.transcribeAudio({ credential, requestId, audio });
assert.equal(result.text, '测试语音');
assert.equal(providerCalls, 1);
assert.equal(providerRequestId, requestId, 'the opaque idempotency ID must reach the provider adapter for support correlation');
const pricedRequest = repository.requests.get(`acct_asr_test:${requestId}`);
assert.equal(pricedRequest.providerName, 'openai');
assert.equal(pricedRequest.modelId, 'gpt-transcribe');
assert.equal(pricedRequest.priceVersion, 'openai-gpt-transcribe-2026-11');
assert.equal(pricedRequest.policyVersion, 'account-asr-monthly-v1');
assert.deepEqual(await asrService.transcribeAudio({ credential, requestId, audio }), result);
assert.equal(providerCalls, 1, 'idempotent replay must not call the provider twice');
const cancelled = new AbortController(); cancelled.abort();
await assert.rejects(() => asrService.transcribeAudio({ credential,
  requestId: 'cancelled-request-id-1234', audio, signal: cancelled.signal }),
{ code: 'asr_request_cancelled', statusCode: 499 });
assert.equal(providerCalls, 1, 'a request cancelled before reservation must not call the provider');
await assert.rejects(() => asrService.transcribeAudio({ credential, requestId, audio: wav(1000, 1) }),
  { code: 'asr_idempotency_conflict', statusCode: 409 });
await assert.rejects(() => asrService.transcribeAudio({ credential: 'invalid', requestId: 'ab'.repeat(18), audio }),
  { code: 'owner_auth_account_credential_invalid', statusCode: 401 });
const usage = await asrService.getUsage({ credential });
assert.equal(usage.usedMs, 1000);
assert.equal(usage.reservedMs, 0);
assert.equal(usage.remainingMs, 59_000);
assert.equal(usage.consent.granted, true);
assert.equal(Object.hasOwn(usage, 'providerCostMicroUsd'), false,
  'customer usage must not expose Ragent provider cost');
assert.equal(repository.usage.get('acct_asr_test:2026-11-01').providerCostMicroUsd, 75,
  'estimated provider cost remains available to Accounts operations but is not returned to clients');
assert.deepEqual(await asrService.runMaintenance(), { unknownOutcomes: 0, expiredReservations: 0,
  purgedRequests: 0, purgedConsentEvents: 0 });
await asrService.setConsent({ credential, action: 'revoke' });
assert.equal((await asrService.getUsage({ credential })).consent.granted, false);
await assert.rejects(() => asrService.transcribeAudio({ credential, requestId, audio }),
  { code: 'asr_consent_required', statusCode: 403 });
assert.equal(providerCalls, 1, 'revocation must block even a cached transcript replay');
assert.equal(JSON.stringify(auditEvents).includes('测试语音'), false, 'transcripts must not be written to audit events');
assert.equal(JSON.stringify(auditEvents).includes(credential), false, 'credentials must not be written to audit events');

const unknownRepository = new MemoryRepository();
await unknownRepository.setConsent({ accountId: 'acct_unknown', deviceId: 'adev', action: 'accepted',
  policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
let uncertainCalls = 0;
const uncertainService = createAccountAsrService({ authenticateAccount: async () => ({ accountId: 'acct_unknown', deviceId: 'adev', plan: 'free' }),
  repository: unknownRepository, transcribe: async () => { uncertainCalls += 1; throw Object.assign(new Error('timeout'), { code: 'asr_provider_outcome_unknown', statusCode: 503 }); },
  enabled: true, env: { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '1' }, clock: () => Date.UTC(2026, 10, 10) });
const unknownId = '4d3c482d-558e-4e03-9ca5-5a65e58662e4';
await assert.rejects(() => uncertainService.transcribeAudio({ credential, requestId: unknownId, audio }), { code: 'asr_provider_outcome_unknown' });
await assert.rejects(() => uncertainService.transcribeAudio({ credential, requestId: unknownId, audio }), { code: 'asr_request_outcome_unknown' });
assert.equal(uncertainCalls, 1, 'uncertain provider outcomes must not be automatically retried');
assert.equal((await uncertainService.getUsage({ credential })).reservedMs, 1000, 'uncertain usage remains reserved');

const tempDir = mkdtempSync(join(tmpdir(), 'ragent-account-asr-'));
const makeHttpRequest = (port, { method, path, headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ hostname: '127.0.0.1', port, method, path, headers: {
    ...(body ? { 'content-length': body.length } : {}), ...headers,
  } }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers,
      body: Buffer.concat(chunks).toString('utf8') }));
  });
  request.on('error', reject);
  if (body) request.write(body);
  request.end();
});

let receivedAudio = null;
let httpProviderCalls = 0;
const injectedService = createAccountAsrService({
  authenticateAccount: async ({ credential: presented }) => {
    assert.equal(presented, credential);
    return { accountId: 'acct_http_asr_test', deviceId: 'adev_http_asr_test', plan: 'free' };
  },
  repository: new MemoryRepository(),
  transcribe: async (requestAudio) => {
    receivedAudio = requestAudio;
    httpProviderCalls += 1;
    return { text: '真实 HTTP 音频', languageCode: 'zh' };
  },
  enabled: true,
  env: { RAGENT_ACCOUNTS_ASR_FREE_MINUTES: '1' },
  clock: () => Date.UTC(2026, 10, 10),
});

const server = await startAccountsServer({ host: '127.0.0.1', port: 0, logger: { level: 'silent' },
  dataFile: join(tempDir, 'accounts.json'), signingKeyFile: join(tempDir, 'signing-key.json'),
  turnBrokerSigningKeyFile: join(tempDir, 'turn-key.json'), publicBaseUrl: 'http://127.0.0.1:0/accounts',
  allowInsecurePublicBaseUrl: true, asrService: injectedService });
try {
  const port = server.server.address().port;
  const blocked = await makeHttpRequest(port, { method: 'POST', path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'audio/wav', 'idempotency-key': requestId }, body: audio });
  assert.equal(blocked.status, 403);
  assert.equal(JSON.parse(blocked.body).code, 'asr_consent_required');
  assert.equal(httpProviderCalls, 0, 'the HTTP route must not reach the provider before consent');

  const usageResponse = await makeHttpRequest(port, { method: 'GET',
    path: '/accounts/v1/owner-auth/account/asr/usage?period=2026-11', headers: { authorization: `Bearer ${credential}` } });
  assert.equal(usageResponse.status, 200);
  const usageBody = JSON.parse(usageResponse.body);
  assert.equal(usageBody.remainingMs, 60_000);
  assert.equal(usageBody.consent.granted, false);
  assert.equal(Object.hasOwn(usageBody, 'providerCostMicroUsd'), false,
    'the public usage contract must not expose Ragent provider costs');

  const consentResponse = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/consent',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ action: 'accept', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION })) });
  assert.equal(consentResponse.status, 200);
  assert.equal(JSON.parse(consentResponse.body).consent.granted, true);
  assert.equal(consentResponse.headers['cache-control'], 'no-store');
  const grantedUsage = await makeHttpRequest(port, { method: 'GET',
    path: '/accounts/v1/owner-auth/account/asr/usage?period=2026-11',
    headers: { authorization: `Bearer ${credential}` } });
  assert.equal(JSON.parse(grantedUsage.body).consent.granted, true);

  const post = await makeHttpRequest(port, { method: 'POST', path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'audio/wav', 'idempotency-key': requestId }, body: audio });
  assert.equal(post.status, 200);
  assert.equal(JSON.parse(post.body).text, '真实 HTTP 音频');
  assert.equal(receivedAudio.equals(audio), true, 'Fastify must pass raw WAV bytes without JSON reconstruction');
  assert.equal(post.headers['cache-control'], 'no-store');
  assert.equal(httpProviderCalls, 1);
  const invalidConsent = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/consent',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ action: 'accept', policyVersion: 'stale', unexpected: true })) });
  assert.equal(invalidConsent.status, 400);
  const revokeResponse = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/consent',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ action: 'revoke' })) });
  assert.equal(JSON.parse(revokeResponse.body).consent.granted, false);
  const replayAfterRevoke = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'audio/wav', 'idempotency-key': requestId },
    body: audio });
  assert.equal(replayAfterRevoke.status, 403);
  assert.equal(JSON.parse(replayAfterRevoke.body).code, 'asr_consent_required');
  assert.equal(httpProviderCalls, 1, 'revocation blocks cached transcripts on the HTTP route');

  const oversized = await makeHttpRequest(port, { method: 'POST', path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'audio/wav', 'idempotency-key': requestId },
    body: Buffer.alloc(ACCOUNT_ASR_MAX_AUDIO_BYTES + 1) });
  assert.equal(oversized.status, 413);
  assert.equal(JSON.parse(oversized.body).code, 'asr_audio_too_large');

  const unsupported = await makeHttpRequest(port, { method: 'POST', path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json', 'idempotency-key': requestId },
    body: Buffer.from('{}') });
  assert.equal(unsupported.status, 415);
  assert.equal(JSON.parse(unsupported.body).code, 'asr_audio_content_type_unsupported');

  // Web session cookie + CSRF authentication support for ASR routes
  const csrfToken = computeWebCsrfToken(server.webCsrfSecret, credential);
  const webCookie = `ragent_web_session=${encodeURIComponent(credential)}; ragent_web_csrf=${encodeURIComponent(csrfToken)}`;
  const webUsage = await makeHttpRequest(port, { method: 'GET',
    path: '/accounts/v1/owner-auth/account/asr/usage?period=2026-11',
    headers: { cookie: webCookie } });
  assert.equal(webUsage.status, 200);
  assert.equal(JSON.parse(webUsage.body).consent.granted, false);

  const webMissingCsrf = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/consent',
    headers: { cookie: webCookie, origin: 'http://127.0.0.1:0', 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ action: 'accept', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION })) });
  assert.equal(webMissingCsrf.status, 403);
  assert.equal(JSON.parse(webMissingCsrf.body).code, 'web_csrf_invalid');

  const webConsent = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/consent',
    headers: { cookie: webCookie, origin: 'http://127.0.0.1:0', 'x-ragent-csrf': csrfToken, 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ action: 'accept', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION })) });
  assert.equal(webConsent.status, 200);
  assert.equal(JSON.parse(webConsent.body).consent.granted, true);

  const webMissingCsrfAudio = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { cookie: webCookie, origin: 'http://127.0.0.1:0', 'content-type': 'audio/wav', 'idempotency-key': 'asr_web_cookie_0001' },
    body: audio });
  assert.equal(webMissingCsrfAudio.status, 403);
  assert.equal(JSON.parse(webMissingCsrfAudio.body).code, 'web_csrf_invalid');

  const webPost = await makeHttpRequest(port, { method: 'POST',
    path: '/accounts/v1/owner-auth/account/asr/transcriptions',
    headers: { cookie: webCookie, origin: 'http://127.0.0.1:0', 'x-ragent-csrf': csrfToken,
      'content-type': 'audio/wav', 'idempotency-key': 'asr_web_cookie_0001' },
    body: audio });
  assert.equal(webPost.status, 200);
  assert.equal(JSON.parse(webPost.body).text, '真实 HTTP 音频');
  assert.equal(httpProviderCalls, 2);
} finally {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
}

const readinessTempDir = mkdtempSync(join(tmpdir(), 'ragent-account-asr-readiness-'));
const unavailableSchemaServer = await startAccountsServer({ host: '127.0.0.1', port: 0, logger: { level: 'silent' },
  dataFile: join(readinessTempDir, 'accounts.json'), signingKeyFile: join(readinessTempDir, 'signing-key.json'),
  turnBrokerSigningKeyFile: join(readinessTempDir, 'turn-key.json'), publicBaseUrl: 'http://127.0.0.1:0/accounts',
  allowInsecurePublicBaseUrl: true, asrService: { enabled: true,
    async checkReady() { throw Object.assign(new Error('missing ASR schema'), { code: 'asr_schema_unavailable' }); } } });
try {
  const readiness = await makeHttpRequest(unavailableSchemaServer.server.address().port, { method: 'GET', path: '/readyz' });
  assert.equal(readiness.status, 503, 'readiness must fail closed when enabled ASR storage is unavailable');
  assert.equal(JSON.parse(readiness.body).speechRecognition, 'unavailable');
} finally {
  await unavailableSchemaServer.close();
  rmSync(readinessTempDir, { recursive: true, force: true });
}

// Global daily budget circuit breaker (Postgres lock ordering + idempotency + service enforcement)
{
  const budgetPgCalls = [];
  let mockedDailySpentMicroUsd = '100';
  let mockedExistingRow = null;
  const fixedNow = Date.UTC(2026, 10, 28, 12, 0, 0);
  const budgetPgClient = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      budgetPgCalls.push({ sql: normalized, params });
      if (normalized.includes('select used_audio_ms, reserved_audio_ms from account_asr_usage')) {
        return { rows: [{ used_audio_ms: '0', reserved_audio_ms: '0' }] };
      }
      if (normalized.includes('select state, audio_sha256, audio_duration_ms')) {
        return { rows: mockedExistingRow ? [mockedExistingRow] : [] };
      }
      if (normalized.includes('select count(*)::int as count')) return { rows: [{ count: 0 }] };
      if (normalized.includes('daily_spent_microusd')) {
        return { rows: [{ daily_spent_microusd: mockedDailySpentMicroUsd }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const budgetPgStore = createAccountAsrPostgresStore({
    pool: { connect: async () => budgetPgClient },
    schema: 'tenant_asr_budget',
    clock: () => fixedNow,
  });

  budgetPgCalls.length = 0;
  await assert.rejects(() => budgetPgStore.reserve({
    accountId: 'acct_pg_budget', deviceId: 'adev_pg_budget', requestId: 'pg-budget-exceeded-1234',
    periodStart: '2026-11-01', audioSha256: 'b'.repeat(64), audioBytes: 32_044, audioDurationMs: 1000,
    monthlyLimitMs: 60_000, priceVersion: 'test-price', policyVersion: 'test-policy',
    globalDailyBudgetMicroUsd: 150, estimatedCostMicroUsd: 75, dayStart: '2026-11-28T00:00:00.000Z',
  }), { code: 'asr_global_daily_budget_exceeded', statusCode: 503 });
  const advisoryIdx = budgetPgCalls.findIndex((c) => c.sql.includes('pg_advisory_xact_lock(742918301)'));
  const usageLockIdx = budgetPgCalls.findIndex((c) => c.sql.includes('select used_audio_ms, reserved_audio_ms from account_asr_usage'));
  const existingIdx = budgetPgCalls.findIndex((c) => c.sql.includes('select state, audio_sha256, audio_duration_ms'));
  const spendIdx = budgetPgCalls.findIndex((c) => c.sql.includes('daily_spent_microusd'));
  assert.ok(advisoryIdx >= 0 && advisoryIdx < usageLockIdx, 'advisory lock must precede account_asr_usage lock');
  assert.ok(existingIdx < spendIdx, 'idempotency lookup must precede daily budget spend check');
  assert.deepEqual(budgetPgCalls[spendIdx].params, ['2026-11-28T00:00:00.000Z', 270_000]);

  // Idempotent reclaim of an already-reserved request must bypass global daily budget rejection.
  budgetPgCalls.length = 0;
  mockedDailySpentMicroUsd = '150';
  mockedExistingRow = {
    state: 'reserved', audio_sha256: 'b'.repeat(64), audio_duration_ms: 1000,
    reserved_duration_ms: 1000, error_code: null, updated_at: new Date(fixedNow - 180_000),
  };
  const reclaimed = await budgetPgStore.reserve({
    accountId: 'acct_pg_budget', deviceId: 'adev_pg_budget', requestId: 'pg-budget-reclaim-1234',
    periodStart: '2026-11-01', audioSha256: 'b'.repeat(64), audioBytes: 32_044, audioDurationMs: 1000,
    monthlyLimitMs: 60_000, priceVersion: 'test-price', policyVersion: 'test-policy',
    globalDailyBudgetMicroUsd: 150, estimatedCostMicroUsd: 75, dayStart: '2026-11-28T00:00:00.000Z',
  });
  assert.deepEqual(reclaimed, { kind: 'reserved', reclaimed: true, reservedDurationMs: 1000 });
  assert.equal(budgetPgCalls.some((c) => c.sql.includes('daily_spent_microusd')), false);

  // Unlimited (`test`) plan skips global budget advisory lock and spend check.
  budgetPgCalls.length = 0;
  mockedExistingRow = null;
  const unlimitedPg = await budgetPgStore.reserve({
    accountId: 'acct_pg_budget', deviceId: 'adev_pg_budget', requestId: 'pg-budget-unlimited-1234',
    periodStart: '2026-11-01', audioSha256: 'b'.repeat(64), audioBytes: 32_044, audioDurationMs: 1000,
    monthlyLimitMs: Number.MAX_SAFE_INTEGER, unlimited: true, priceVersion: 'test-price', policyVersion: 'test-policy',
    globalDailyBudgetMicroUsd: 150, estimatedCostMicroUsd: 75, dayStart: '2026-11-28T00:00:00.000Z',
  });
  assert.deepEqual(unlimitedPg, { kind: 'reserved', reclaimed: false, reservedDurationMs: 1000 });
  assert.equal(budgetPgCalls.some((c) => c.sql.includes('pg_advisory_xact_lock(742918301)')), false);
  assert.equal(budgetPgCalls.some((c) => c.sql.includes('daily_spent_microusd')), false);
}

{
  const budgetRepo = new MemoryRepository();
  for (const accountId of ['acct_budget_a', 'acct_budget_b', 'acct_budget_test']) {
    await budgetRepo.setConsent({ accountId, deviceId: `dev_${accountId}`,
      action: 'accepted', policyVersion: ACCOUNT_ASR_CONSENT_POLICY_VERSION });
  }
  const budgetAudits = [];
  let budgetProviderCalls = 0;
  let releaseInFlight;
  let inFlightGate = null;
  const authByToken = async ({ credential: token }) => {
    if (token === 'tok_a') return { accountId: 'acct_budget_a', deviceId: 'dev_acct_budget_a', plan: 'free' };
    if (token === 'tok_b') return { accountId: 'acct_budget_b', deviceId: 'dev_acct_budget_b', plan: 'free' };
    return { accountId: 'acct_budget_test', deviceId: 'dev_acct_budget_test', plan: 'test' };
  };
  const budgetService = createAccountAsrService({
    authenticateAccount: authByToken,
    repository: budgetRepo,
    transcribe: async (_audio, { requestId: id }) => {
      budgetProviderCalls += 1;
      if (inFlightGate) await inFlightGate;
      return { text: `ok-${id}`, languageCode: 'en' };
    },
    enabled: true,
    env: { RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '150' },
    clock: () => Date.UTC(2026, 10, 28, 8, 0, 0),
    audit: (event) => budgetAudits.push(event),
  });

  // (a) Requests within the 150 microUSD daily budget succeed (2 x 75 = 150).
  const firstRes = await budgetService.transcribeAudio({
    credential: 'tok_a', requestId: 'budget-within-limit-0001', audio,
  });
  assert.equal(firstRes.text, 'ok-budget-within-limit-0001');

  // (e) Hold the second request in-flight (fills 75 + 75 = 150), verify concurrent
  // idempotent retry of that already-reserved request succeeds even while budget is full.
  inFlightGate = new Promise((resolve) => { releaseInFlight = resolve; });
  const secondPromise = budgetService.transcribeAudio({
    credential: 'tok_b', requestId: 'budget-within-limit-0002', audio,
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  // (b) Another new request exceeds the daily budget -> 503 + audit event.
  await assert.rejects(() => budgetService.transcribeAudio({
    credential: 'tok_a', requestId: 'budget-over-limit-00003', audio,
  }), { code: 'asr_global_daily_budget_exceeded', statusCode: 503 });
  assert.deepEqual(budgetAudits.find((e) => e.event === 'account_asr.global_daily_budget_exceeded'), {
    event: 'account_asr.global_daily_budget_exceeded',
    accountId: 'acct_budget_a',
    dayStart: '2026-11-28T00:00:00.000Z',
    dailyBudgetMicroUsd: 150,
  });

  // Retry of the already-reserved in-flight request succeeds while budget is full.
  const retrySameInFlight = budgetService.transcribeAudio({
    credential: 'tok_b', requestId: 'budget-within-limit-0002', audio,
  });
  releaseInFlight();
  inFlightGate = null;
  const [secondRes, retryRes] = await Promise.all([secondPromise, retrySameInFlight]);
  assert.equal(secondRes.text, 'ok-budget-within-limit-0002');
  assert.deepEqual(retryRes, secondRes);
  assert.equal(budgetProviderCalls, 2);

  // Replay after settlement also succeeds while budget is full (and across a fresh
  // service instance sharing the repo, returns 409 result_expired rather than 503).
  assert.deepEqual(await budgetService.transcribeAudio({
    credential: 'tok_b', requestId: 'budget-within-limit-0002', audio,
  }), secondRes);
  const secondInstance = createAccountAsrService({
    authenticateAccount: authByToken,
    repository: budgetRepo,
    transcribe: async () => ({ text: 'unexpected' }),
    enabled: true,
    env: { RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: '150' },
    clock: () => Date.UTC(2026, 10, 28, 8, 5, 0),
  });
  await assert.rejects(() => secondInstance.transcribeAudio({
    credential: 'tok_b', requestId: 'budget-within-limit-0002', audio,
  }), { code: 'asr_idempotency_result_expired', statusCode: 409 });

  // (d) The `test` (unlimited: true) plan bypasses the global daily budget even when full.
  const testPlanRes = await budgetService.transcribeAudio({
    credential: 'tok_test', requestId: 'budget-test-plan-000004', audio,
  });
  assert.equal(testPlanRes.text, 'ok-budget-test-plan-000004');

  // (c) 'unlimited' and '0' disable the global daily budget cap.
  for (const [idx, envValue] of ['unlimited', '0'].entries()) {
    const uncappedService = createAccountAsrService({
      authenticateAccount: authByToken,
      repository: budgetRepo,
      transcribe: async () => ({ text: `uncapped-${idx}` }),
      enabled: true,
      env: { RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD: envValue },
      clock: () => Date.UTC(2026, 10, 28, 9, 0, 0),
    });
    const uncappedRes = await uncappedService.transcribeAudio({
      credential: 'tok_a', requestId: `budget-uncapped-${idx}-123456`, audio,
    });
    assert.equal(uncappedRes.text, `uncapped-${idx}`);
    assert.equal(budgetRepo.requests.get(`acct_budget_a:budget-uncapped-${idx}-123456`).globalDailyBudgetMicroUsd, null);
  }
}

console.log('account ASR tests passed');
