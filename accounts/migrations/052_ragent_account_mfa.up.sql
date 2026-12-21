-- Store only the passkey public material and the encrypted authenticator seed.
-- The password credential's FK handles account deletion.
alter table ragent_password_credentials
  add column if not exists mfa_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(mfa_state) = 'object');

create unique index if not exists ragent_passkey_id_unique
  on ragent_password_credentials ((mfa_state #>> '{passkey,id}'))
  where mfa_state ? 'passkey';
