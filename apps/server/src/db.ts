import { newId } from '@splitter/schema/ids'

import type { Env } from './env.ts'
import { newInboundToken, newInviteCode } from './security.ts'

export const INVITE_TTL = 14 * 864e5

export type UserRow = {
  id: string
  name: string
  email: string | null
  google_sub: string | null
  upi_vpa: string | null
  inbound_token: string
  forwarding_reset_at?: number | null
  forward_seen_at?: number | null
  hints_json: string | null
  notify_min_amount: number
  created_at: number
  updated_at: number
}

export type MailConnectionRow = {
  user_id: string
  provider: string
  email: string
  refresh_token_enc: string
  history_id: string | null
  watch_expires_at: number | null
  status: string
  last_error: string | null
  last_sync_at: number | null
  created_at: number
}

export const getUser = (env: Env, id: string) => env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>()

export const getUserByGoogleSub = (env: Env, sub: string) =>
  env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(sub).first<UserRow>()

export const getUserByInboundToken = (env: Env, token: string) =>
  env.DB.prepare('SELECT * FROM users WHERE inbound_token = ?').bind(token.toLowerCase()).first<UserRow>()

export const createUser = async (env: Env, u: { name: string; email?: string | null; googleSub?: string | null; upiVpa?: string | null }) => {
  const now = Date.now()
  const row: UserRow = {
    id: newId(16),
    name: u.name,
    email: u.email ?? null,
    google_sub: u.googleSub ?? null,
    upi_vpa: u.upiVpa ?? null,
    inbound_token: newInboundToken(),
    hints_json: null,
    notify_min_amount: 10000,
    created_at: now,
    updated_at: now,
  }
  await env.DB.prepare(
    'INSERT INTO users (id, name, email, google_sub, upi_vpa, inbound_token, hints_json, notify_min_amount, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(row.id, row.name, row.email, row.google_sub, row.upi_vpa, row.inbound_token, row.hints_json, row.notify_min_amount, now, now)
    .run()
  return row
}

export const updateUser = (env: Env, id: string, patch: Partial<Pick<UserRow, 'name' | 'email' | 'upi_vpa' | 'hints_json' | 'notify_min_amount' | 'google_sub'>>) => {
  const keys = Object.keys(patch) as (keyof typeof patch)[]
  if (keys.length === 0) return Promise.resolve()
  const sets = keys.map((k) => `${k} = ?`).join(', ')
  return env.DB.prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => patch[k] ?? null), Date.now(), id)
    .run()
}

// ---- groups --------------------------------------------------------------------------------

export const isGroupMember = async (env: Env, groupId: string, userId: string) =>
  (await env.DB.prepare('SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId).first()) !== null

/**
 * First user to sync a never-seen group id becomes its creator. Group ids are random 16-char ids
 * that are only ever shared with members, so this lets groups be created fully offline.
 * Creation is rate limited by the caller.
 */
export const ensureGroupAccess = async (env: Env, groupId: string, userId: string, allowCreate = true): Promise<boolean> => {
  if (await isGroupMember(env, groupId, userId)) return true
  if (!allowCreate) return false
  const now = Date.now()
  const inserted = await env.DB.prepare('INSERT OR IGNORE INTO groups_registry (id, created_by, invite_code, invite_expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(groupId, userId, newInviteCode(), now + INVITE_TTL, now)
    .run()
  if (inserted.meta.changes === 1) {
    await env.DB.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').bind(groupId, userId, now).run()
    return true
  }
  return false
}

export type GroupRow = { id: string; created_by: string; invite_code: string; invite_expires_at: number | null; creator_member_id: string | null; name: string | null }

export const getGroup = (env: Env, groupId: string) => env.DB.prepare('SELECT * FROM groups_registry WHERE id = ?').bind(groupId).first<GroupRow>()

/** Valid, unexpired invite only. */
export const getGroupByInvite = (env: Env, code: string) =>
  env.DB.prepare('SELECT * FROM groups_registry WHERE invite_code = ? AND (invite_expires_at IS NULL OR invite_expires_at > ?)')
    .bind(code.toUpperCase().replace(/[^0-9A-Z]/g, ''), Date.now())
    .first<GroupRow>()

/** Re-issue the invite (new code, fresh expiry). Old codes stop working. */
export const rotateInvite = async (env: Env, groupId: string) => {
  const code = newInviteCode()
  const expires = Date.now() + INVITE_TTL
  await env.DB.prepare('UPDATE groups_registry SET invite_code = ?, invite_expires_at = ? WHERE id = ?').bind(code, expires, groupId).run()
  return { code, expires }
}

/** Keep an invite alive while members are actively sharing it. */
export const refreshInviteIfStale = async (env: Env, group: GroupRow) => {
  if (group.invite_expires_at && group.invite_expires_at - Date.now() > INVITE_TTL / 2) return group
  const { code, expires } = group.invite_expires_at && group.invite_expires_at < Date.now() ? await rotateInvite(env, group.id) : { code: group.invite_code, expires: Date.now() + INVITE_TTL }
  await env.DB.prepare('UPDATE groups_registry SET invite_expires_at = ? WHERE id = ?').bind(expires, group.id).run()
  return { ...group, invite_code: code, invite_expires_at: expires }
}

export const addGroupMember = (env: Env, groupId: string, userId: string) =>
  env.DB.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').bind(groupId, userId, Date.now()).run()

export const removeGroupMember = (env: Env, groupId: string, userId: string) =>
  env.DB.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId).run()

export const setGroupName = (env: Env, groupId: string, name: string) =>
  env.DB.prepare('UPDATE groups_registry SET name = ? WHERE id = ?').bind(name, groupId).run()

export const listUserGroups = (env: Env, userId: string) =>
  env.DB.prepare('SELECT g.id, g.name FROM group_members m JOIN groups_registry g ON g.id = m.group_id WHERE m.user_id = ?')
    .bind(userId)
    .all<{ id: string; name: string | null }>()

// ---- push tokens ---------------------------------------------------------------------------

/**
 * A push token identifies a device install. It belongs to the session that registered it, so
 * signing in on the device moves it to the new account and signing out removes it.
 */
export const savePushToken = (env: Env, userId: string, sessionId: string, token: string, platform: string) =>
  env.DB.prepare(
    'INSERT INTO push_tokens (token, user_id, session_id, platform, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, platform = excluded.platform, updated_at = excluded.updated_at',
  )
    .bind(token, userId, sessionId, platform, Date.now())
    .run()

export const getPushTokens = async (env: Env, userId: string) =>
  (await env.DB.prepare('SELECT token FROM push_tokens WHERE user_id = ?').bind(userId).all<{ token: string }>()).results.map((r) => r.token)

export const deletePushToken = (env: Env, token: string) => env.DB.prepare('DELETE FROM push_tokens WHERE token = ?').bind(token).run()

// ---- mail ----------------------------------------------------------------------------------

export const getMailConnection = (env: Env, userId: string, provider = 'gmail') =>
  env.DB.prepare('SELECT * FROM mail_connections WHERE user_id = ? AND provider = ?').bind(userId, provider).first<MailConnectionRow>()

export const getMailConnectionsByEmail = async (env: Env, email: string) =>
  (await env.DB.prepare("SELECT * FROM mail_connections WHERE lower(email) = lower(?) AND status = 'active'").bind(email).all<MailConnectionRow>()).results

export const listActiveMailConnections = async (env: Env) =>
  (await env.DB.prepare("SELECT * FROM mail_connections WHERE status = 'active'").all<MailConnectionRow>()).results

export const upsertMailConnection = (env: Env, c: Pick<MailConnectionRow, 'user_id' | 'provider' | 'email' | 'refresh_token_enc' | 'history_id'>) =>
  env.DB.prepare(
    `INSERT INTO mail_connections (user_id, provider, email, refresh_token_enc, history_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET email = excluded.email, refresh_token_enc = excluded.refresh_token_enc, history_id = excluded.history_id, status = 'active', last_error = NULL`,
  )
    .bind(c.user_id, c.provider, c.email, c.refresh_token_enc, c.history_id, Date.now())
    .run()

export const updateMailConnection = (env: Env, userId: string, provider: string, patch: Partial<Pick<MailConnectionRow, 'history_id' | 'watch_expires_at' | 'status' | 'last_error' | 'last_sync_at'>>) => {
  const keys = Object.keys(patch) as (keyof typeof patch)[]
  if (keys.length === 0) return Promise.resolve()
  return env.DB.prepare(`UPDATE mail_connections SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE user_id = ? AND provider = ?`)
    .bind(...keys.map((k) => patch[k] ?? null), userId, provider)
    .run()
}

export const deleteMailConnection = (env: Env, userId: string, provider: string) =>
  env.DB.prepare('DELETE FROM mail_connections WHERE user_id = ? AND provider = ?').bind(userId, provider).run()

// ---- inbox ---------------------------------------------------------------------------------

export type InboxRow = {
  id: string
  user_id: string
  source: string
  message_id: string
  txn_json: string
  amount: number
  direction: string
  last4: string | null
  occurred_at: number
  created_at: number
  delivered_at: number | null
  notified_at: number | null
}

export const pendingInbox = async (env: Env, userId: string) =>
  (await env.DB.prepare('SELECT * FROM inbox WHERE user_id = ? AND delivered_at IS NULL ORDER BY occurred_at DESC LIMIT 200').bind(userId).all<InboxRow>()).results

export const ackInbox = (env: Env, userId: string, ids: string[]) => {
  if (ids.length === 0) return Promise.resolve()
  const now = Date.now()
  return env.DB.batch(ids.map((id) => env.DB.prepare('UPDATE inbox SET delivered_at = ? WHERE id = ? AND user_id = ?').bind(now, id, userId)))
}

// ---- oauth state ---------------------------------------------------------------------------

export type OAuthClient = 'app' | 'web'
export type OAuthState = { state: string; user_id: string | null; mode: 'signin' | 'gmail'; code_challenge: string; client: OAuthClient; created_at: number }

export const saveOAuthState = (env: Env, s: { state: string; userId: string | null; mode: 'signin' | 'gmail'; codeChallenge: string; client: OAuthClient }) =>
  env.DB.prepare('INSERT INTO oauth_states (state, user_id, mode, code_challenge, client, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(s.state, s.userId, s.mode, s.codeChallenge, s.client, Date.now())
    .run()

export const peekOAuthState = (env: Env, state: string) =>
  env.DB.prepare('SELECT state, user_id, mode, code_challenge, client, created_at FROM oauth_states WHERE state = ? AND created_at > ?').bind(state, Date.now() - 15 * 60_000).first<OAuthState>()

/** Single use. */
export const takeOAuthState = async (env: Env, state: string) => {
  if (!state || state.length > 64) return null
  const row = await env.DB.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING state, user_id, mode, code_challenge, client, created_at').bind(state).first<OAuthState>()
  if (!row || Date.now() - row.created_at > 15 * 60_000 || !row.code_challenge) return null
  return row
}

// ---- account deletion ----------------------------------------------------------------------

/** Remove everything the server holds about a user. Group history stays with the other members. */
export const deleteUserData = (env: Env, userId: string) =>
  env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM identities WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM push_tokens WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM mail_connections WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM inbox WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM forwarding_codes WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM oauth_states WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM auth_codes WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM group_members WHERE user_id = ?').bind(userId),
    env.DB.prepare('UPDATE group_member_slots SET user_id = NULL WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ])
