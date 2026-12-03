-- Self-service Ragent email/password accounts and email verification codes.
create table if not exists ragent_password_credentials (
  account_id          text primary key references accounts(account_id) on delete cascade,
  email_normalized    text not null unique,
  password_hash       text not null check (password_hash ~ '^[a-f0-9]{128}$'),
  password_salt       text not null check (password_salt ~ '^[a-f0-9]{64}$'),
  password_algorithm  text not null default 'scrypt-32768-8-1',
  email_verified_at   timestamptz not null,
  password_updated_at timestamptz not null default now(),
  failed_attempts     integer not null default 0 check (failed_attempts >= 0),
  locked_until        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists ragent_password_credentials_email_idx
  on ragent_password_credentials (email_normalized);

create table if not exists account_email_verifications (
  verification_id   text primary key,
  purpose           text not null check (purpose in ('register', 'reset_password')),
  email_normalized  text not null,
  code_hash         text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  attempt_count     integer not null default 0 check (attempt_count >= 0),
  max_attempts      integer not null default 5 check (max_attempts > 0),
  created_at        timestamptz not null,
  expires_at        timestamptz not null check (expires_at > created_at),
  consumed_at       timestamptz,
  request_ip_hash   text
);

create index if not exists account_email_verifications_lookup_idx
  on account_email_verifications (email_normalized, purpose, created_at desc);

create index if not exists account_email_verifications_expires_idx
  on account_email_verifications (expires_at);
