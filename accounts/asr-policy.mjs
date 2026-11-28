export const ACCOUNT_ASR_POLICY_VERSION = 'account-asr-monthly-v1';
export const ACCOUNT_ASR_CONSENT_POLICY_VERSION = 'account-asr-openai-transcription-v3';
export const ACCOUNT_ASR_PROVIDER = 'openai';
export const ACCOUNT_ASR_MODEL = 'gpt-transcribe';
export const ACCOUNT_ASR_PRICE_VERSION = 'openai-gpt-transcribe-2026-11';
export const ACCOUNT_ASR_PRICE_MICROUSD_PER_HOUR = 270_000;

// Default monthly caps documented in docs/account-asr-service-plan.md;
// operators can override via RAGENT_ACCOUNTS_ASR_FREE_MINUTES (and PLUS/PRO).
const DEFAULT_MINUTES = Object.freeze({ free: 15, plus: 120, pro: 600 });
export const DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD = 10_000_000;

function positiveMinutes(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 100_000 ? parsed : fallback;
}

export function resolveAccountAsrGlobalBudget(env = process.env) {
  const raw = env?.RAGENT_ACCOUNTS_ASR_GLOBAL_DAILY_BUDGET_MICROUSD;
  if (raw == null) {
    return { dailyBudgetMicroUsd: DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD, enforced: true };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { dailyBudgetMicroUsd: DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD, enforced: true };
  }
  if (trimmed.toLowerCase() === 'unlimited') {
    return { dailyBudgetMicroUsd: null, enforced: false };
  }
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (parsed === 0) return { dailyBudgetMicroUsd: null, enforced: false };
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return { dailyBudgetMicroUsd: parsed, enforced: true };
    }
  }
  return { dailyBudgetMicroUsd: DEFAULT_ASR_GLOBAL_DAILY_BUDGET_MICROUSD, enforced: true };
}

export function resolveAccountAsrLimits(plan, env = process.env) {
  const normalized = String(plan || '').trim().toLowerCase();
  if (normalized === 'test') return {
    plan: 'test', policyVersion: ACCOUNT_ASR_POLICY_VERSION, unlimited: true,
    monthlyLimitMs: Number.MAX_SAFE_INTEGER, monthlyLimitMinutes: Math.floor(Number.MAX_SAFE_INTEGER / 60_000),
  };
  const key = normalized === 'plus' || normalized === 'pro' ? normalized : 'free';
  const minutes = positiveMinutes(env[`RAGENT_ACCOUNTS_ASR_${key.toUpperCase()}_MINUTES`], DEFAULT_MINUTES[key]);
  return {
    plan: key,
    policyVersion: ACCOUNT_ASR_POLICY_VERSION,
    monthlyLimitMs: minutes * 60_000,
    monthlyLimitMinutes: minutes,
  };
}

export function estimateAccountAsrCostMicroUsd(durationMs) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) throw new TypeError('A non-negative audio duration is required');
  return Math.ceil(durationMs * ACCOUNT_ASR_PRICE_MICROUSD_PER_HOUR / 3_600_000);
}

export function accountAsrPeriodStart(now = Date.now()) {
  const at = new Date(now);
  if (!Number.isFinite(at.getTime())) throw new TypeError('A valid clock value is required');
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export function accountAsrUtcDayStart(now = Date.now()) {
  if (now === null || (typeof now !== 'number' && typeof now !== 'string' && !(now instanceof Date))) {
    throw new TypeError('A valid clock value is required');
  }
  const at = new Date(now);
  if (!Number.isFinite(at.getTime())) throw new TypeError('A valid clock value is required');
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())).toISOString();
}

export function normalizeAccountAsrPeriod(value, now = Date.now()) {
  if (value == null || value === '') return accountAsrPeriodStart(now).slice(0, 7);
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw Object.assign(new Error('The usage period must be YYYY-MM.'), { code: 'asr_usage_period_invalid', statusCode: 400 });
  }
  return value;
}
