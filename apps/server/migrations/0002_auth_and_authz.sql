-- Production auth + server-side authorisation.

-- Verified identities. A user can have several (Apple, Google, email); each maps to one user.
CREATE TABLE identities (
  provider TEXT NOT NULL,            -- 'apple' | 'google' | 'email'
  subject TEXT NOT NULL,             -- provider user id (email address for 'email', lower-cased)
  user_id TEXT NOT NULL,
  email TEXT,                        -- verified email, if the provider vouched for it
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX identities_user ON identities(user_id);
CREATE INDEX identities_email ON identities(email);

-- Opaque session tokens. Only a SHA-256 of the token is stored.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- public id (for listing / revoking a device)
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  device_name TEXT,
  platform TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,       -- sliding: pushed forward on use
  revoked_at INTEGER
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Email one-time codes. Only an HMAC of the code is stored.
CREATE TABLE email_otps (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);

-- One-time codes handed back to the app after a browser OAuth round trip (bound to a PKCE challenge).
CREATE TABLE auth_codes (
  code_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,             -- 'signin' | 'gmail'
  code_challenge TEXT NOT NULL,
  user_id TEXT,                      -- signin: resolved user; gmail: the user who started the link
  payload_enc TEXT,                  -- gmail: encrypted refresh token + profile
  expires_at INTEGER NOT NULL
);

-- Fixed-window rate limiting.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- OAuth state now carries the PKCE challenge and (for Gmail) a pre-authorised link ticket.
ALTER TABLE oauth_states ADD COLUMN code_challenge TEXT;

-- Invites expire and can be rotated; the creator member id lets the server enforce admin actions.
ALTER TABLE groups_registry ADD COLUMN invite_expires_at INTEGER;
ALTER TABLE groups_registry ADD COLUMN creator_member_id TEXT;

-- Push tokens belong to the session that registered them (sign-out removes them).
ALTER TABLE push_tokens ADD COLUMN session_id TEXT;

-- Server-side projection of group membership/ownership, maintained from validated sync events.
CREATE TABLE group_member_slots (
  group_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  user_id TEXT,
  added_by TEXT,
  removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, member_id)
);
CREATE INDEX group_member_slots_user ON group_member_slots(group_id, user_id);

CREATE TABLE group_records (
  group_id TEXT NOT NULL,
  record_id TEXT NOT NULL,           -- expense or settlement id
  kind TEXT NOT NULL,                -- 'expense' | 'settlement'
  created_by TEXT NOT NULL,          -- member id
  parties TEXT NOT NULL,             -- JSON array of member ids involved (payers + participants, or from/to)
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, record_id)
);

-- Per-user daily counters for expensive work (LLM parses).
CREATE TABLE usage_counters (
  key TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  count INTEGER NOT NULL
);
