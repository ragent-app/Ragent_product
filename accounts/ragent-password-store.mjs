// Ragent self-service email/password credential & verification store.
// Supports both PostgreSQL (production) and file/in-memory store (unit tests).
import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const SCRYPT_PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const SCRYPT_ALGO = 'scrypt-32768-8-1';
const DUMMY_SALT = Buffer.alloc(32, 0x5a);
const DUMMY_KEY = Buffer.alloc(64, 0xa5);

export const RAGENT_PASSWORD_MIN_LENGTH = 10;
export const RAGENT_PASSWORD_MAX_LENGTH = 256;
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_COOLDOWN_MS = 60 * 1000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const EMAIL_CODE_MAX_PER_HOUR = 8;
export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function createError(code, message, statusCode = 400, extra = {}) {
  return Object.assign(new Error(message), { code, statusCode }, extra);
}

// Both stores return newest first. Use the same time window for enforcing
// the limit and telling a second browser when it can request another code.
function enforceEmailCooldown(recent, nowMs) {
  if (!recent.length) return;
  const created = entry => new Date(entry.created_at ?? entry.createdAt).getTime();
  const latest = recent[0];
  const nextSend = (latest.consumed_at ?? latest.consumedAt) ? 0 : created(latest) + EMAIL_CODE_COOLDOWN_MS;
  const hourly = recent.length >= EMAIL_CODE_MAX_PER_HOUR;
  if (!hourly && !(nextSend > nowMs)) return;
  const error = hourly
    ? createError('ragent_auth_code_rate_limited', 'Too many verification emails requested. Try again later.', 429)
    : createError('ragent_auth_code_cooldown', 'Please wait before requesting another verification code.', 429);
  const allowedAt = hourly ? Math.max(nextSend, created(recent[EMAIL_CODE_MAX_PER_HOUR - 1]) + 3600000) : nextSend;
  error.retryAfterSeconds = Math.max(1, Math.ceil((allowedAt - nowMs) / 1000));
  throw error;
}

function sha256(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

function safeSchema(schema) {
  const value = String(schema || 'public');
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) throw new TypeError('Invalid Accounts schema name');
  return value;
}

export function normalizeRagentEmail(value) {
  const normalized = trimString(value).toLowerCase();
  if (!normalized || normalized.length > 254 || /[\r\n\0\s]/.test(normalized)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw createError('ragent_auth_email_invalid', 'Please enter a valid email address.', 400);
  }
  return normalized;
}

export function validateRagentPassword(value) {
  if (typeof value !== 'string' || value.length < RAGENT_PASSWORD_MIN_LENGTH || value.length > RAGENT_PASSWORD_MAX_LENGTH
    || !value.trim()) {
    throw createError(
      'ragent_auth_password_invalid',
      `Password must be ${RAGENT_PASSWORD_MIN_LENGTH}–${RAGENT_PASSWORD_MAX_LENGTH} characters.`,
      400,
    );
  }
  return value;
}

export function normalizeDisplayName(value, email) {
  const raw = trimString(value).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 80);
  if (raw) return raw;
  const localPart = trimString(email).split('@')[0] || 'Ragent user';
  return localPart.slice(0, 80);
}

export function generateEmailVerificationCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashEmailVerificationCode({ email, purpose, code }) {
  return sha256(`ragent-email-otp-v1\n${purpose}\n${email}\n${trimString(code)}`);
}

export async function hashRagentPassword(password) {
  validateRagentPassword(password);
  const salt = randomBytes(32);
  const key = await derive(password, salt, 64, SCRYPT_PARAMS);
  const hashHex = key.toString('hex');
  key.fill(0);
  return {
    algorithm: SCRYPT_ALGO,
    salt: salt.toString('hex'),
    hash: hashHex,
  };
}

export async function verifyRagentPasswordHash(password, credential) {
  const candidate = typeof password === 'string' && password.length <= RAGENT_PASSWORD_MAX_LENGTH
    ? password : 'invalid-ragent-password';
  const hasRecord = Boolean(
    credential
    && credential.passwordAlgorithm === SCRYPT_ALGO
    && /^[a-f0-9]{64}$/.test(credential.passwordSalt || '')
    && /^[a-f0-9]{128}$/.test(credential.passwordHash || ''),
  );
  const salt = hasRecord ? Buffer.from(credential.passwordSalt, 'hex') : DUMMY_SALT;
  const expected = hasRecord ? Buffer.from(credential.passwordHash, 'hex') : DUMMY_KEY;
  const derived = await derive(candidate, salt, 64, SCRYPT_PARAMS);
  const matches = timingSafeEqual(derived, expected);
  derived.fill(0);
  return hasRecord && matches && typeof password === 'string' && password.length >= RAGENT_PASSWORD_MIN_LENGTH;
}

function sameHexHash(a, b) {
  if (!/^[a-f0-9]{64}$/.test(a || '') || !/^[a-f0-9]{64}$/.test(b || '')) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function validateCodeFormat(code) {
  const trimmed = trimString(code);
  if (!/^\d{6}$/.test(trimmed)) {
    throw createError('ragent_auth_code_invalid', 'Verification code must be 6 digits.', 400);
  }
  return trimmed;
}

function revokeAccountCredentialsInDraft(draft, accountId, atIso) {
  if (Array.isArray(draft.accountCredentials)) {
    for (const item of draft.accountCredentials) {
      if (item.accountId === accountId && !item.revokedAt) item.revokedAt = atIso;
    }
  }
}

/** PostgreSQL implementation sharing the Accounts advisory lock with store.mutate. */
export function createPostgresRagentPasswordStore({ pool, schema = 'public', clock = Date.now } = {}) {
  if (!pool?.connect) throw new TypeError('A PostgreSQL pool is required');
  const tenantSchema = safeSchema(schema);

  async function transaction(run, { lock = false } = {}) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      if (tenantSchema !== 'public') {
        await client.query('select set_config($1, $2, true)', ['search_path', tenantSchema]);
      }
      await client.query('select set_config($1, $2, true)', ['lock_timeout', '5000ms']);
      await client.query('select set_config($1, $2, true)', ['statement_timeout', '15000ms']);
      if (lock) await client.query('select pg_advisory_xact_lock(hashtext($1))', ['ragent_accounts_store_v1']);
      const result = await run(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return Object.freeze({
    async checkReady() {
      return transaction(async (client) => {
        await client.query('select account_id, mfa_state from ragent_password_credentials limit 0');
        await client.query('select verification_id from account_email_verifications limit 0');
        return true;
      });
    },

    // Serialize changes, OTP consumption and WebAuthn signature counters per account.
    async withLoginFactors({ accountId, passkeyId }, operation) {
      return transaction(async (client) => {
        const result = await client.query(
          `select c.account_id, c.password_updated_at, c.email_normalized, c.mfa_state, a.name, a.provider_subject
           from ragent_password_credentials c join accounts a on a.account_id = c.account_id
           where a.provider = 'ragent' and a.deletion_requested_at is null and ${passkeyId
             ? "c.mfa_state ? 'passkey' and c.mfa_state #>> '{passkey,id}' = $1"
             : 'c.account_id = $1'}
           for update of c`, [passkeyId || accountId],
        );
        const row = result.rows[0];
        if (!row) return null;
        const state = row.mfa_state;
        const before = JSON.stringify(state);
        const value = await operation({
          accountId: row.account_id, provider: 'ragent', providerSubject: row.provider_subject,
          email: row.email_normalized, name: row.name,
        }, state, new Date(row.password_updated_at).toISOString());
        if (JSON.stringify(state) !== before) {
          await client.query('update ragent_password_credentials set mfa_state = $1 where account_id = $2',
            [JSON.stringify(state), row.account_id]);
        }
        return value;
      });
    },

    async issueEmailCode({ email, purpose, code, requestIpHash = '' }) {
      const normalizedEmail = normalizeRagentEmail(email);
      if (!['register', 'reset_password'].includes(purpose)) {
        throw createError('ragent_auth_request_invalid', 'Invalid verification purpose.', 400);
      }
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const hourAgoIso = new Date(nowMs - 60 * 60 * 1000).toISOString();
      const expiresAtIso = new Date(nowMs + EMAIL_CODE_TTL_MS).toISOString();
      const codeHash = hashEmailVerificationCode({ email: normalizedEmail, purpose, code });

      return transaction(async (client) => {
        await client.query(
          `delete from account_email_verifications
           where verification_id in (
             select verification_id from account_email_verifications
             where expires_at <= $1 limit 128
           )`,
          [nowIso],
        );

        const existingCred = (await client.query(
          `select c.account_id, a.deletion_requested_at,
                  exists(select 1 from account_devices d where d.account_id = c.account_id and d.revoked_at is null) as has_active_device
           from ragent_password_credentials c
           join accounts a on a.account_id = c.account_id
           where c.email_normalized = $1 limit 1`,
          [normalizedEmail],
        )).rows[0];

        if (purpose === 'register' && existingCred && (existingCred.has_active_device || existingCred.deletion_requested_at)) {
          throw createError('ragent_auth_email_taken', 'An account with this email already exists.', 409, {
            recoveryAction: 'sign_in',
          });
        }
        if (purpose === 'reset_password' && !existingCred) {
          // Do not reveal whether an email is registered on password reset.
          return { shouldSend: false, expiresAt: expiresAtIso };
        }

        const recent = (await client.query(
          `select created_at, consumed_at from account_email_verifications
           where email_normalized = $1 and purpose = $2 and created_at >= $3
           order by created_at desc`,
          [normalizedEmail, purpose, hourAgoIso],
        )).rows;

        enforceEmailCooldown(recent, nowMs);

        await client.query(
          `insert into account_email_verifications
           (verification_id, purpose, email_normalized, code_hash, attempt_count, max_attempts, created_at, expires_at, request_ip_hash)
           values ($1, $2, $3, $4, 0, $5, $6, $7, $8)`,
          [randomUUID(), purpose, normalizedEmail, codeHash, EMAIL_CODE_MAX_ATTEMPTS, nowIso, expiresAtIso, requestIpHash || null],
        );
        return { shouldSend: true, email: normalizedEmail, expiresAt: expiresAtIso };
      });
    },

    async registerAccount({ email, code, password, displayName = '' }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const validCode = validateCodeFormat(code);
      const safeName = normalizeDisplayName(displayName, normalizedEmail);
      // Compute scrypt outside the database transaction and advisory lock.
      const passwordRecord = await hashRagentPassword(password);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const candidateHash = hashEmailVerificationCode({ email: normalizedEmail, purpose: 'register', code: validCode });

      return transaction(async (client) => {
        const existing = (await client.query(
          `select c.*, a.provider, a.provider_subject, a.name as account_name, a.deletion_requested_at,
                  exists(select 1 from account_devices d where d.account_id = c.account_id and d.revoked_at is null) as has_active_device
           from ragent_password_credentials c
           join accounts a on a.account_id = c.account_id
           where c.email_normalized = $1 for update of c`,
          [normalizedEmail],
        )).rows[0];
        if (existing && (existing.has_active_device || existing.deletion_requested_at)) {
          throw createError('ragent_auth_email_taken', 'An account with this email already exists.', 409, {
            recoveryAction: 'sign_in',
          });
        }

        if (existing) {
          const latest = (await client.query(
            `select * from account_email_verifications
             where email_normalized = $1 and purpose = 'register'
             order by created_at desc limit 1 for update`,
            [normalizedEmail],
          )).rows[0];
          if (!latest || new Date(latest.expires_at).getTime() <= nowMs) {
            throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
              recoveryAction: 'resend_code',
            });
          }
          if (!latest.consumed_at) {
            if (latest.attempt_count >= latest.max_attempts) {
              throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429, {
                recoveryAction: 'resend_code',
              });
            }
            if (!sameHexHash(latest.code_hash, candidateHash)) {
              await client.query(
                'update account_email_verifications set attempt_count = attempt_count + 1 where verification_id = $1',
                [latest.verification_id],
              );
              throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400, {
                recoveryAction: 'retry_code',
              });
            }
            await client.query(
              'update account_email_verifications set consumed_at = $2 where verification_id = $1',
              [latest.verification_id, nowIso],
            );
            await client.query(
              `update ragent_password_credentials
               set password_hash = $2, password_salt = $3, password_algorithm = $4,
                   password_updated_at = $5, updated_at = $5
               where account_id = $1`,
              [existing.account_id, passwordRecord.hash, passwordRecord.salt, passwordRecord.algorithm, nowIso],
            );
            if (trimString(displayName)) {
              await client.query('update accounts set name = $2 where account_id = $1', [existing.account_id, safeName]);
            }
            return {
              accountId: String(existing.account_id),
              provider: String(existing.provider || 'ragent'),
              providerSubject: String(existing.provider_subject || ''),
              email: normalizedEmail,
              name: trimString(displayName) ? safeName : String(existing.account_name || safeName),
              registrationState: 'created_pending_binding',
              recoveredPendingBinding: true,
            };
          }
          const sameCode = sameHexHash(latest.code_hash, candidateHash);
          const samePassword = sameCode && await verifyRagentPasswordHash(password, {
            passwordHash: existing.password_hash,
            passwordSalt: existing.password_salt,
            passwordAlgorithm: existing.password_algorithm,
          });
          if (!samePassword) {
            throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
              recoveryAction: 'resend_code',
            });
          }
          return {
            accountId: String(existing.account_id),
            provider: String(existing.provider || 'ragent'),
            providerSubject: String(existing.provider_subject || ''),
            email: normalizedEmail,
            name: String(existing.account_name || safeName),
            registrationState: 'created_pending_binding',
            recoveredPendingBinding: true,
          };
        }

        const verification = (await client.query(
          `select * from account_email_verifications
           where email_normalized = $1 and purpose = 'register' and consumed_at is null
           order by created_at desc limit 1 for update`,
          [normalizedEmail],
        )).rows[0];

        if (!verification || new Date(verification.expires_at).getTime() <= nowMs) {
          throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
            recoveryAction: 'resend_code',
          });
        }
        if (verification.attempt_count >= verification.max_attempts) {
          throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429, {
            recoveryAction: 'resend_code',
          });
        }
        if (!sameHexHash(verification.code_hash, candidateHash)) {
          await client.query(
            'update account_email_verifications set attempt_count = attempt_count + 1 where verification_id = $1',
            [verification.verification_id],
          );
          throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400, {
            recoveryAction: 'retry_code',
          });
        }

        const accountId = `acct_ragent_${randomBytes(24).toString('hex')}`;
        const providerSubject = `ragent_sub_${randomUUID()}`;

        await client.query(
          `update account_email_verifications set consumed_at = $2 where verification_id = $1`,
          [verification.verification_id, nowIso],
        );
        await client.query(
          `insert into accounts (account_id, provider, provider_subject, email, name, created_at)
           values ($1, 'ragent', $2, $3, $4, $5)`,
          [accountId, providerSubject, normalizedEmail, safeName, nowIso],
        );
        await client.query(
          `insert into ragent_password_credentials
           (account_id, email_normalized, password_hash, password_salt, password_algorithm, email_verified_at, password_updated_at, created_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, $6, $6, $6)`,
          [accountId, normalizedEmail, passwordRecord.hash, passwordRecord.salt, passwordRecord.algorithm, nowIso],
        );

        return {
          accountId,
          provider: 'ragent',
          providerSubject,
          email: normalizedEmail,
          name: safeName,
          registrationState: 'created_pending_binding',
        };
      }, { lock: true });
    },

    async verifyPasswordLogin({ email, password }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();

      const row = await transaction(async (client) => {
        const res = await client.query(
          `select c.*, a.provider, a.provider_subject, a.email, a.name, a.deletion_requested_at
           from ragent_password_credentials c
           join accounts a on a.account_id = c.account_id
           where c.email_normalized = $1
           limit 1`,
          [normalizedEmail],
        );
        return res.rows[0] || null;
      });

      if (row?.deletion_requested_at) {
        throw createError('account_deletion_pending', 'This account is pending deletion.', 403);
      }
      if (row?.locked_until && new Date(row.locked_until).getTime() > nowMs) {
        // Still run bounded KDF work to avoid leaking lock state via timing.
        await verifyRagentPasswordHash('invalid-ragent-password', null);
        throw createError('ragent_auth_account_locked', 'Too many failed sign-in attempts. Try again later.', 429, {
          recoveryAction: 'reset_password_or_wait',
          retryAfterSeconds: Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - nowMs) / 1000)),
        });
      }

      const credentialView = row ? {
        passwordAlgorithm: row.password_algorithm,
        passwordSalt: row.password_salt,
        passwordHash: row.password_hash,
      } : null;
      const valid = await verifyRagentPasswordHash(password, credentialView);

      if (!row || !valid) {
        if (row) {
          await transaction(async (client) => {
            const current = (await client.query(
              'select failed_attempts from ragent_password_credentials where account_id = $1 for update',
              [row.account_id],
            )).rows[0];
            if (!current) return;
            const nextAttempts = Number(current.failed_attempts || 0) + 1;
            const lockedUntil = nextAttempts >= LOGIN_MAX_FAILED_ATTEMPTS
              ? new Date(nowMs + LOGIN_LOCKOUT_MS).toISOString()
              : null;
            await client.query(
              `update ragent_password_credentials
               set failed_attempts = $2, locked_until = $3, updated_at = $4
               where account_id = $1`,
              [row.account_id, nextAttempts, lockedUntil, nowIso],
            );
          });
        }
        throw createError('ragent_auth_credentials_invalid', 'Incorrect email or password.', 401, {
          recoveryAction: 'retry_or_reset',
        });
      }

      await transaction(async (client) => {
        await client.query(
          `update ragent_password_credentials
           set failed_attempts = 0, locked_until = null, updated_at = $2
           where account_id = $1 and (failed_attempts <> 0 or locked_until is not null)`,
          [row.account_id, nowIso],
        );
      });

      return {
        accountId: String(row.account_id),
        provider: 'ragent',
        providerSubject: String(row.provider_subject),
        email: String(row.email || normalizedEmail),
        name: String(row.name || normalizeDisplayName('', normalizedEmail)),
      };
    },

    async resetPassword({ email, code, newPassword }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const validCode = validateCodeFormat(code);
      const passwordRecord = await hashRagentPassword(newPassword);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const candidateHash = hashEmailVerificationCode({ email: normalizedEmail, purpose: 'reset_password', code: validCode });

      return transaction(async (client) => {
        const cred = (await client.query(
          `select c.account_id, a.deletion_requested_at
           from ragent_password_credentials c
           join accounts a on a.account_id = c.account_id
           where c.email_normalized = $1 for update`,
          [normalizedEmail],
        )).rows[0];

        const verification = (await client.query(
          `select * from account_email_verifications
           where email_normalized = $1 and purpose = 'reset_password' and consumed_at is null
           order by created_at desc limit 1 for update`,
          [normalizedEmail],
        )).rows[0];

        if (!cred || cred.deletion_requested_at || !verification || new Date(verification.expires_at).getTime() <= nowMs) {
          throw createError('ragent_auth_code_expired', 'Reset code is invalid or expired.', 400);
        }
        if (verification.attempt_count >= verification.max_attempts) {
          throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429);
        }
        if (!sameHexHash(verification.code_hash, candidateHash)) {
          await client.query(
            'update account_email_verifications set attempt_count = attempt_count + 1 where verification_id = $1',
            [verification.verification_id],
          );
          throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400);
        }

        await client.query(
          'update account_email_verifications set consumed_at = $2 where verification_id = $1',
          [verification.verification_id, nowIso],
        );
        await client.query(
          `update ragent_password_credentials
           set password_hash = $2, password_salt = $3, password_algorithm = $4,
               password_updated_at = $5, failed_attempts = 0, locked_until = null, updated_at = $5
           where account_id = $1`,
          [cred.account_id, passwordRecord.hash, passwordRecord.salt, passwordRecord.algorithm, nowIso],
        );
        // Revoke all active account credentials and web browser sessions on password reset.
        await client.query(
          'update account_credentials set revoked_at = $2 where account_id = $1 and revoked_at is null',
          [cred.account_id, nowIso],
        );
        await client.query(
          'update web_browser_sessions set revoked_at = $2 where account_id = $1 and revoked_at is null',
          [cred.account_id, nowIso],
        );
        return { accountId: String(cred.account_id), email: normalizedEmail };
      }, { lock: true });
    },

    async verifyAccountPassword({ email, password, expectedAccountId = null }) {
      const verified = await this.verifyPasswordLogin({ email, password });
      if (expectedAccountId && verified.accountId !== expectedAccountId) {
        throw createError('account_deletion_different_account', 'Authenticated account does not match.', 409);
      }
      return verified;
    },

    async lookupByEmail(email) {
      const normalizedEmail = normalizeRagentEmail(email);
      return transaction(async (client) => {
        const row = (await client.query(
          `select c.account_id, a.provider, a.provider_subject, a.email, a.name
           from ragent_password_credentials c
           join accounts a on a.account_id = c.account_id
           where c.email_normalized = $1 limit 1`,
          [normalizedEmail],
        )).rows[0];
        return row ? {
          accountId: String(row.account_id),
          provider: String(row.provider),
          providerSubject: String(row.provider_subject),
          email: String(row.email || normalizedEmail),
          name: String(row.name || ''),
        } : null;
      });
    },
  });
}

/** File/memory-backed repository for non-PostgreSQL dev & test servers. */
export function createStoreBackedRagentPasswordStore({ store, clock = Date.now } = {}) {
  if (!store || typeof store.mutate !== 'function') throw new TypeError('An Accounts store is required');

  function getCreds(draft) {
    if (!Array.isArray(draft.ragentPasswordCredentials)) draft.ragentPasswordCredentials = [];
    return draft.ragentPasswordCredentials;
  }
  function getCodes(draft) {
    if (!Array.isArray(draft.accountEmailVerifications)) draft.accountEmailVerifications = [];
    return draft.accountEmailVerifications;
  }

  return Object.freeze({
    async checkReady() {
      return true;
    },

    async withLoginFactors({ accountId, passkeyId }, operation) {
      return store.mutate(async (draft) => {
        const credentials = getCreds(draft);
        const row = credentials.find(item => passkeyId
          ? item.mfaState?.passkey?.id === passkeyId : item.accountId === accountId);
        const account = row && draft.accounts?.find(item => item.accountId === row.accountId
          && item.provider === 'ragent' && !item.deletionRequestedAt);
        if (!account) return null;
        const state = row.mfaState ??= {};
        const value = await operation({
          accountId: account.accountId, provider: 'ragent', providerSubject: account.providerSubject,
          email: row.emailNormalized, name: account.name,
        }, state, row.passwordUpdatedAt);
        if (state.passkey && credentials.some(item => item !== row && item.mfaState?.passkey?.id === state.passkey.id)) {
          throw createError('ragent_mfa_invalid', 'This passkey is already registered.', 409);
        }
        return value;
      });
    },

    async issueEmailCode({ email, purpose, code, requestIpHash = '' }) {
      const normalizedEmail = normalizeRagentEmail(email);
      if (!['register', 'reset_password'].includes(purpose)) {
        throw createError('ragent_auth_request_invalid', 'Invalid verification purpose.', 400);
      }
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtIso = new Date(nowMs + EMAIL_CODE_TTL_MS).toISOString();
      const codeHash = hashEmailVerificationCode({ email: normalizedEmail, purpose, code });

      return store.mutate(async (draft) => {
        const creds = getCreds(draft);
        const codes = getCodes(draft);
        draft.accountEmailVerifications = codes.filter((item) => Date.parse(item.expiresAt || '') > nowMs);

        const existingCred = creds.find((item) => item.emailNormalized === normalizedEmail);
        if (purpose === 'register' && existingCred) {
          const accountRow = draft.accounts?.find((item) => item.accountId === existingCred.accountId);
          const hasActiveDevice = Array.isArray(draft.accountDevices)
            && draft.accountDevices.some((device) => device.accountId === existingCred.accountId && !device.revokedAt);
          if (hasActiveDevice || accountRow?.deletionRequestedAt) {
            throw createError('ragent_auth_email_taken', 'An account with this email already exists.', 409, {
              recoveryAction: 'sign_in',
            });
          }
        }
        if (purpose === 'reset_password' && !existingCred) {
          return { shouldSend: false, expiresAt: expiresAtIso };
        }

        const recent = draft.accountEmailVerifications
          .filter((item) => item.emailNormalized === normalizedEmail && item.purpose === purpose
            && Date.parse(item.createdAt || '') >= nowMs - 60 * 60 * 1000)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

        enforceEmailCooldown(recent, nowMs);

        draft.accountEmailVerifications.push({
          verificationId: randomUUID(),
          purpose,
          emailNormalized: normalizedEmail,
          codeHash,
          attemptCount: 0,
          maxAttempts: EMAIL_CODE_MAX_ATTEMPTS,
          createdAt: nowIso,
          expiresAt: expiresAtIso,
          consumedAt: '',
          requestIpHash,
        });
        return { shouldSend: true, email: normalizedEmail, expiresAt: expiresAtIso };
      });
    },

    async registerAccount({ email, code, password, displayName = '' }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const validCode = validateCodeFormat(code);
      const safeName = normalizeDisplayName(displayName, normalizedEmail);
      const passwordRecord = await hashRagentPassword(password);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const candidateHash = hashEmailVerificationCode({ email: normalizedEmail, purpose: 'register', code: validCode });

      return store.mutate(async (draft) => {
        if (!Array.isArray(draft.accounts)) draft.accounts = [];
        const creds = getCreds(draft);
        const codes = getCodes(draft);

        const existingCred = creds.find((item) => item.emailNormalized === normalizedEmail);
        if (existingCred) {
          const accountRow = draft.accounts.find((item) => item.accountId === existingCred.accountId);
          const hasActiveDevice = Array.isArray(draft.accountDevices)
            && draft.accountDevices.some((device) => device.accountId === existingCred.accountId && !device.revokedAt);
          if (hasActiveDevice || accountRow?.deletionRequestedAt) {
            throw createError('ragent_auth_email_taken', 'An account with this email already exists.', 409, {
              recoveryAction: 'sign_in',
            });
          }
          const latest = codes
            .filter((item) => item.emailNormalized === normalizedEmail && item.purpose === 'register')
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
          if (!latest || Date.parse(latest.expiresAt || '') <= nowMs) {
            throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
              recoveryAction: 'resend_code',
            });
          }
          if (!latest.consumedAt) {
            if (latest.attemptCount >= latest.maxAttempts) {
              throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429, {
                recoveryAction: 'resend_code',
              });
            }
            if (!sameHexHash(latest.codeHash, candidateHash)) {
              latest.attemptCount += 1;
              throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400, {
                recoveryAction: 'retry_code',
              });
            }
            latest.consumedAt = nowIso;
            existingCred.passwordHash = passwordRecord.hash;
            existingCred.passwordSalt = passwordRecord.salt;
            existingCred.passwordAlgorithm = passwordRecord.algorithm;
            existingCred.passwordUpdatedAt = nowIso;
            existingCred.updatedAt = nowIso;
            if (accountRow && trimString(displayName)) accountRow.name = safeName;
            return {
              accountId: existingCred.accountId,
              provider: String(accountRow?.provider || 'ragent'),
              providerSubject: String(accountRow?.providerSubject || ''),
              email: normalizedEmail,
              name: accountRow?.name || safeName,
              registrationState: 'created_pending_binding',
              recoveredPendingBinding: true,
            };
          }
          const sameCode = sameHexHash(latest.codeHash, candidateHash);
          const samePassword = sameCode && await verifyRagentPasswordHash(password, existingCred);
          if (!samePassword) {
            throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
              recoveryAction: 'resend_code',
            });
          }
          return {
            accountId: existingCred.accountId,
            provider: String(accountRow?.provider || 'ragent'),
            providerSubject: String(accountRow?.providerSubject || ''),
            email: normalizedEmail,
            name: accountRow?.name || safeName,
            registrationState: 'created_pending_binding',
            recoveredPendingBinding: true,
          };
        }

        const verification = codes
          .filter((item) => item.emailNormalized === normalizedEmail && item.purpose === 'register' && !item.consumedAt)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];

        if (!verification || Date.parse(verification.expiresAt || '') <= nowMs) {
          throw createError('ragent_auth_code_expired', 'Verification code is invalid or expired.', 400, {
            recoveryAction: 'resend_code',
          });
        }
        if (verification.attemptCount >= verification.maxAttempts) {
          throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429, {
            recoveryAction: 'resend_code',
          });
        }
        if (!sameHexHash(verification.codeHash, candidateHash)) {
          verification.attemptCount += 1;
          throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400, {
            recoveryAction: 'retry_code',
          });
        }

        const accountId = `acct_ragent_${randomBytes(24).toString('hex')}`;
        const providerSubject = `ragent_sub_${randomUUID()}`;
        verification.consumedAt = nowIso;
        draft.accounts.push({
          accountId,
          provider: 'ragent',
          providerSubject,
          email: normalizedEmail,
          name: safeName,
          createdAt: nowIso,
        });
        creds.push({
          accountId,
          emailNormalized: normalizedEmail,
          passwordHash: passwordRecord.hash,
          passwordSalt: passwordRecord.salt,
          passwordAlgorithm: passwordRecord.algorithm,
          emailVerifiedAt: nowIso,
          passwordUpdatedAt: nowIso,
          failedAttempts: 0,
          lockedUntil: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        return {
          accountId,
          provider: 'ragent',
          providerSubject,
          email: normalizedEmail,
          name: safeName,
          registrationState: 'created_pending_binding',
        };
      });
    },

    async verifyPasswordLogin({ email, password }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();

      const snapshot = await store.mutate(async (draft) => {
        const cred = getCreds(draft).find((item) => item.emailNormalized === normalizedEmail) || null;
        const account = cred
          ? (draft.accounts || []).find((item) => item.accountId === cred.accountId) || null
          : null;
        return { cred: cred ? { ...cred } : null, account: account ? { ...account } : null };
      });

      if (snapshot.account?.deletionRequestedAt) {
        throw createError('account_deletion_pending', 'This account is pending deletion.', 403);
      }
      if (snapshot.cred?.lockedUntil && Date.parse(snapshot.cred.lockedUntil) > nowMs) {
        await verifyRagentPasswordHash('invalid-ragent-password', null);
        throw createError('ragent_auth_account_locked', 'Too many failed sign-in attempts. Try again later.', 429, {
          recoveryAction: 'reset_password_or_wait',
          retryAfterSeconds: Math.max(1, Math.ceil((Date.parse(snapshot.cred.lockedUntil) - nowMs) / 1000)),
        });
      }

      const valid = await verifyRagentPasswordHash(password, snapshot.cred);
      if (!snapshot.cred || !snapshot.account || !valid) {
        if (snapshot.cred) {
          await store.mutate(async (draft) => {
            const cred = getCreds(draft).find((item) => item.accountId === snapshot.cred.accountId);
            if (!cred) return;
            cred.failedAttempts = Number(cred.failedAttempts || 0) + 1;
            cred.lockedUntil = cred.failedAttempts >= LOGIN_MAX_FAILED_ATTEMPTS
              ? new Date(nowMs + LOGIN_LOCKOUT_MS).toISOString()
              : '';
            cred.updatedAt = nowIso;
          });
        }
        throw createError('ragent_auth_credentials_invalid', 'Incorrect email or password.', 401, {
          recoveryAction: 'retry_or_reset',
        });
      }

      if (snapshot.cred.failedAttempts || snapshot.cred.lockedUntil) {
        await store.mutate(async (draft) => {
          const cred = getCreds(draft).find((item) => item.accountId === snapshot.cred.accountId);
          if (cred) {
            cred.failedAttempts = 0;
            cred.lockedUntil = '';
            cred.updatedAt = nowIso;
          }
        });
      }

      return {
        accountId: snapshot.account.accountId,
        provider: 'ragent',
        providerSubject: snapshot.account.providerSubject,
        email: snapshot.account.email || normalizedEmail,
        name: snapshot.account.name || normalizeDisplayName('', normalizedEmail),
      };
    },

    async resetPassword({ email, code, newPassword }) {
      const normalizedEmail = normalizeRagentEmail(email);
      const validCode = validateCodeFormat(code);
      const passwordRecord = await hashRagentPassword(newPassword);
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const candidateHash = hashEmailVerificationCode({ email: normalizedEmail, purpose: 'reset_password', code: validCode });

      return store.mutate(async (draft) => {
        const creds = getCreds(draft);
        const codes = getCodes(draft);
        const cred = creds.find((item) => item.emailNormalized === normalizedEmail);
        const account = cred ? (draft.accounts || []).find((item) => item.accountId === cred.accountId) : null;
        const verification = codes
          .filter((item) => item.emailNormalized === normalizedEmail && item.purpose === 'reset_password' && !item.consumedAt)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];

        if (!cred || !account || account.deletionRequestedAt || !verification || Date.parse(verification.expiresAt || '') <= nowMs) {
          throw createError('ragent_auth_code_expired', 'Reset code is invalid or expired.', 400);
        }
        if (verification.attemptCount >= verification.maxAttempts) {
          throw createError('ragent_auth_code_locked', 'Too many invalid verification attempts. Request a new code.', 429);
        }
        if (!sameHexHash(verification.codeHash, candidateHash)) {
          verification.attemptCount += 1;
          throw createError('ragent_auth_code_invalid', 'Incorrect verification code.', 400);
        }

        verification.consumedAt = nowIso;
        cred.passwordHash = passwordRecord.hash;
        cred.passwordSalt = passwordRecord.salt;
        cred.passwordAlgorithm = passwordRecord.algorithm;
        cred.passwordUpdatedAt = nowIso;
        cred.failedAttempts = 0;
        cred.lockedUntil = '';
        cred.updatedAt = nowIso;
        revokeAccountCredentialsInDraft(draft, cred.accountId, nowIso);
        return { accountId: cred.accountId, email: normalizedEmail };
      });
    },

    async verifyAccountPassword({ email, password, expectedAccountId = null }) {
      const verified = await this.verifyPasswordLogin({ email, password });
      if (expectedAccountId && verified.accountId !== expectedAccountId) {
        throw createError('account_deletion_different_account', 'Authenticated account does not match.', 409);
      }
      return verified;
    },

    async lookupByEmail(email) {
      const normalizedEmail = normalizeRagentEmail(email);
      return store.mutate(async (draft) => {
        const cred = getCreds(draft).find((item) => item.emailNormalized === normalizedEmail);
        const account = cred ? (draft.accounts || []).find((item) => item.accountId === cred.accountId) : null;
        if (!cred || !account) return null;
        return {
          accountId: account.accountId,
          provider: account.provider,
          providerSubject: account.providerSubject,
          email: account.email || normalizedEmail,
          name: account.name || '',
        };
      });
    },
  });
}
