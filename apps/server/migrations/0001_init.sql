-- Server-side registry. Synced app data (expenses, transactions…) lives in LiveStore
-- event logs inside the SyncBackendDO Durable Objects, not here.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  google_sub TEXT UNIQUE,
  upi_vpa TEXT,
  inbound_token TEXT UNIQUE NOT NULL,
  hints_json TEXT,
  notify_min_amount INTEGER NOT NULL DEFAULT 10000,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX users_email ON users(email);

CREATE TABLE groups_registry (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE group_members (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members(user_id);

CREATE TABLE push_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX push_tokens_user ON push_tokens(user_id);

CREATE TABLE mail_connections (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  email TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  history_id TEXT,
  watch_expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  last_error TEXT,
  last_sync_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE INDEX mail_connections_email ON mail_connections(email);

-- Parsed transactions waiting to be pulled into the user's LiveStore (then marked delivered).
CREATE TABLE inbox (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  message_id TEXT NOT NULL,
  txn_json TEXT NOT NULL,
  amount INTEGER NOT NULL,
  direction TEXT NOT NULL,
  last4 TEXT,
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  notified_at INTEGER,
  UNIQUE (user_id, message_id)
);
CREATE INDEX inbox_user_pending ON inbox(user_id, delivered_at);
CREATE INDEX inbox_user_dupe ON inbox(user_id, amount, occurred_at);

CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT,
  mode TEXT NOT NULL,
  app_redirect TEXT,
  created_at INTEGER NOT NULL
);

-- Gmail forwarding confirmation codes (for the forward-to-address mail path).
CREATE TABLE forwarding_codes (
  user_id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  link TEXT,
  received_at INTEGER NOT NULL
);
