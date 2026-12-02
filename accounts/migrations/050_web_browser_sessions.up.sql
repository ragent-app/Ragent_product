create table if not exists web_browser_sessions (
  session_id text primary key,
  session_hash text not null unique,
  csrf_hash text not null,
  account_id text not null references accounts(account_id) on delete cascade,
  device_id text not null references account_devices(device_id) on delete cascade,
  key_fingerprint text not null,
  user_agent_label text not null default '',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists idx_web_browser_sessions_account_active
  on web_browser_sessions(account_id, expires_at)
  where revoked_at is null;

create table if not exists web_login_challenges (
  challenge_id text primary key,
  nonce_hash text not null,
  browser_state_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create index if not exists idx_web_login_challenges_expiry
  on web_login_challenges(expires_at);
