import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

import { createUser, getUser, type UserRow } from './db.ts'
import { isDev, type Env } from './env.ts'
import { hmacHex, newOtp, randomToken, safeEqual, sha256Hex } from './security.ts'

const DAY = 864e5
export const SESSION_IDLE_TTL = 60 * DAY
export const SESSION_MAX_AGE = 365 * DAY
const OTP_TTL = 10 * 60_000
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_AFTER = 30_000

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 400,
  ) {
    super(message)
  }
}

// ---- rate limiting --------------------------------------------------------------------------

/** Fixed-window counter in D1. Returns false once `limit` is exceeded within `windowMs`. */
export const rateLimit = async (env: Env, key: string, limit: number, windowMs: number) => {
  const now = Date.now()
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= ?2 - ?3 THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start <= ?2 - ?3 THEN ?2 ELSE rate_limits.window_start END
     RETURNING count`,
  )
    .bind(key, now, windowMs)
    .first<{ count: number }>()
  return (row?.count ?? 1) <= limit
}

export const enforceRateLimit = async (env: Env, key: string, limit: number, windowMs: number) => {
  if (!(await rateLimit(env, key, limit, windowMs))) throw new AuthError('Too many attempts. Try again in a little while.', 429)
}

// ---- sessions -------------------------------------------------------------------------------

export type Device = { name?: string; platform?: string }
export type SessionInfo = { sessionId: string; userId: string }

export const createSession = async (env: Env, userId: string, device: Device = {}) => {
  const token = randomToken(32)
  const id = randomToken(12)
  const now = Date.now()
  await env.DB.prepare(
    'INSERT INTO sessions (id, token_hash, user_id, device_name, platform, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, await sha256Hex(token), userId, device.name?.slice(0, 80) ?? null, device.platform?.slice(0, 20) ?? null, now, now, now + SESSION_IDLE_TTL)
    .run()
  return { token, sessionId: id }
}

/** Resolve a bearer token. Sliding expiry: extends the session at most once an hour. */
export const authenticate = async (env: Env, token: string | undefined | null): Promise<SessionInfo | null> => {
  if (!token || token.length < 40 || token.length > 64) return null
  const row = await env.DB.prepare('SELECT id, user_id, created_at, last_used_at, expires_at, revoked_at FROM sessions WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .first<{ id: string; user_id: string; created_at: number; last_used_at: number; expires_at: number; revoked_at: number | null }>()
  const now = Date.now()
  if (!row || row.revoked_at !== null || row.expires_at < now || now - row.created_at > SESSION_MAX_AGE) return null
  if (now - row.last_used_at > 3600e3) {
    await env.DB.prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?').bind(now, now + SESSION_IDLE_TTL, row.id).run()
  }
  return { sessionId: row.id, userId: row.user_id }
}

export const revokeSession = async (env: Env, userId: string, sessionId: string) => {
  await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL').bind(Date.now(), sessionId, userId),
    env.DB.prepare('DELETE FROM push_tokens WHERE session_id = ? AND user_id = ?').bind(sessionId, userId),
  ])
}

export const revokeAllSessions = async (env: Env, userId: string, exceptSessionId?: string) => {
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?').bind(now, userId, exceptSessionId ?? ''),
    env.DB.prepare('DELETE FROM push_tokens WHERE user_id = ? AND (session_id IS NULL OR session_id != ?)').bind(userId, exceptSessionId ?? ''),
  ])
}

export const listSessions = async (env: Env, userId: string) =>
  (
    await env.DB.prepare(
      'SELECT id, device_name, platform, created_at, last_used_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC',
    )
      .bind(userId, Date.now())
      .all<{ id: string; device_name: string | null; platform: string | null; created_at: number; last_used_at: number }>()
  ).results

// ---- identities -----------------------------------------------------------------------------

export type VerifiedIdentity = {
  provider: 'apple' | 'google' | 'email'
  subject: string
  /** Only set when the provider has verified the address. */
  email: string | null
  name?: string | null
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

/**
 * Find the user for a verified identity, linking to an existing account that owns the same
 * verified email, or create a new account.
 */
export const resolveIdentity = async (env: Env, id: VerifiedIdentity): Promise<{ user: UserRow; isNew: boolean }> => {
  const email = id.email ? normalizeEmail(id.email) : null
  const existing = await env.DB.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').bind(id.provider, id.subject).first<{ user_id: string }>()
  if (existing) {
    const user = await getUser(env, existing.user_id)
    if (user) return { user, isNew: false }
  }
  let user: UserRow | null = null
  if (email) {
    const byEmail = await env.DB.prepare('SELECT user_id FROM identities WHERE email = ? ORDER BY created_at LIMIT 1').bind(email).first<{ user_id: string }>()
    if (byEmail) user = await getUser(env, byEmail.user_id)
  }
  const isNew = !user
  if (!user) {
    const fallbackName = email ? email.split('@')[0]! : 'You'
    user = await createUser(env, { name: (id.name?.trim() || fallbackName).slice(0, 60), email })
  }
  await env.DB.prepare('INSERT OR IGNORE INTO identities (provider, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id.provider, id.subject, user.id, email, Date.now())
    .run()
  if (email && !user.email) await env.DB.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').bind(email, Date.now(), user.id).run()
  return { user, isNew }
}

export const listIdentities = async (env: Env, userId: string) =>
  (await env.DB.prepare('SELECT provider, email, created_at FROM identities WHERE user_id = ?').bind(userId).all<{ provider: string; email: string | null; created_at: number }>()).results

// ---- email one-time codes -------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i

const otpHash = (env: Env, email: string, code: string) => hmacHex(env, `otp:${email}:${code}`)

const sendEmail = async (env: Env, to: string, subject: string, text: string, html: string) => {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new AuthError('Email sign-in is not configured on this server.', 503)
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text, html }),
  })
  if (!res.ok) {
    console.error('email send failed', res.status, (await res.text()).slice(0, 300))
    throw new AuthError('Could not send the email. Try again.', 503)
  }
}

export const emailConfigured = (env: Env) => Boolean(env.RESEND_API_KEY && env.EMAIL_FROM) || isDev(env)

/** Send a 6-digit code. Rate limited per address and per IP. Never reveals whether an account exists. */
/**
 * App Store / Play review account: `REVIEW_LOGIN` secret = "reviewer@yourdomain.com:123456".
 * That one address signs in with that fixed code and never gets an email. Unset = off.
 */
const reviewLogin = (env: Env) => {
  const [email, code] = (env.REVIEW_LOGIN ?? '').split(':')
  return email && code && /^\d{6}$/.test(code) ? { email: normalizeEmail(email), code } : null
}

export const startEmailOtp = async (env: Env, rawEmail: string, ip: string): Promise<{ devCode?: string }> => {
  const email = normalizeEmail(rawEmail ?? '')
  if (!EMAIL_RE.test(email)) throw new AuthError('Enter a valid email address.')
  if (reviewLogin(env)?.email === email) return {}
  await enforceRateLimit(env, `otp-ip:${ip}`, 20, 3600e3)
  await enforceRateLimit(env, `otp-email:${email}`, 5, 3600e3)
  const prev = await env.DB.prepare('SELECT sent_at FROM email_otps WHERE email = ?').bind(email).first<{ sent_at: number }>()
  if (prev && Date.now() - prev.sent_at < OTP_RESEND_AFTER) throw new AuthError('Wait a few seconds before asking for another code.', 429)

  const code = newOtp()
  const now = Date.now()
  await env.DB.prepare(
    'INSERT INTO email_otps (email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at',
  )
    .bind(email, await otpHash(env, email, code), now + OTP_TTL, now)
    .run()

  if (isDev(env) && !env.RESEND_API_KEY) return { devCode: code }
  await sendEmail(
    env,
    email,
    `${code} is your Splitter code`,
    `Your Splitter sign-in code is ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this email.`,
    `<p>Your Splitter sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>`,
  )
  return {}
}

export const verifyEmailOtp = async (env: Env, rawEmail: string, rawCode: string, ip: string): Promise<VerifiedIdentity> => {
  const email = normalizeEmail(rawEmail ?? '')
  const code = (rawCode ?? '').replace(/\D/g, '')
  await enforceRateLimit(env, `otp-verify-ip:${ip}`, 50, 3600e3)
  const review = reviewLogin(env)
  if (review?.email === email) {
    await enforceRateLimit(env, `otp-review:${email}`, 20, 3600e3)
    if (!safeEqual(code, review.code)) throw new AuthError('That code is wrong or has expired.', 401)
    return { provider: 'email', subject: email, email }
  }
  const row = await env.DB.prepare('SELECT code_hash, expires_at, attempts FROM email_otps WHERE email = ?').bind(email).first<{ code_hash: string; expires_at: number; attempts: number }>()
  const invalid = new AuthError('That code is wrong or has expired.', 401)
  if (!row || row.expires_at < Date.now()) throw invalid
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    await env.DB.prepare('DELETE FROM email_otps WHERE email = ?').bind(email).run()
    throw new AuthError('Too many wrong codes. Ask for a new one.', 429)
  }
  if (code.length !== 6 || !safeEqual(await otpHash(env, email, code), row.code_hash)) {
    await env.DB.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE email = ?').bind(email).run()
    throw invalid
  }
  await env.DB.prepare('DELETE FROM email_otps WHERE email = ?').bind(email).run()
  return { provider: 'email', subject: email, email }
}

// ---- Sign in with Apple ---------------------------------------------------------------------

let appleJwks: JWTVerifyGetKey | null = null
const appleKeys = () => (appleJwks ??= createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys')))

/**
 * Verify an Apple identity token. The app sends the raw nonce; Apple signed SHA-256(rawNonce).
 * `keys` is injectable for tests.
 */
export const verifyAppleToken = async (
  env: Env,
  identityToken: string,
  rawNonce: string,
  name?: string | null,
  keys: JWTVerifyGetKey = appleKeys(),
): Promise<VerifiedIdentity> => {
  const audiences = env.APPLE_AUDIENCES.split(',').map((s) => s.trim()).filter(Boolean)
  if (audiences.length === 0) throw new AuthError('Sign in with Apple is not configured on this server.', 503)
  if (!rawNonce || rawNonce.length < 16) throw new AuthError('Missing nonce.')
  let payload
  try {
    ;({ payload } = await jwtVerify(identityToken, keys, { issuer: 'https://appleid.apple.com', audience: audiences, algorithms: ['RS256'] }))
  } catch {
    throw new AuthError('Apple sign-in could not be verified.', 401)
  }
  if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, await sha256Hex(rawNonce))) throw new AuthError('Apple sign-in could not be verified.', 401)
  if (!payload.sub) throw new AuthError('Apple sign-in could not be verified.', 401)
  const verified = payload.email_verified === true || payload.email_verified === 'true'
  return { provider: 'apple', subject: payload.sub, email: verified && typeof payload.email === 'string' ? payload.email : null, name: name ?? null }
}

// ---- one-time app codes (browser OAuth → app, bound to PKCE) --------------------------------

export const issueAuthCode = async (env: Env, a: { purpose: 'signin' | 'gmail'; codeChallenge: string; userId: string | null; payloadEnc?: string | null }) => {
  const code = randomToken(24)
  await env.DB.prepare('INSERT INTO auth_codes (code_hash, purpose, code_challenge, user_id, payload_enc, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(code), a.purpose, a.codeChallenge, a.userId, a.payloadEnc ?? null, Date.now() + 5 * 60_000)
    .run()
  return code
}

/** Single use: the row is deleted whether or not the verifier matches. */
export const takeAuthCode = async (env: Env, code: string, purpose: 'signin' | 'gmail') => {
  if (!code || code.length > 64) return null
  const hash = await sha256Hex(code)
  const row = await env.DB.prepare('DELETE FROM auth_codes WHERE code_hash = ? RETURNING purpose, code_challenge, user_id, payload_enc, expires_at')
    .bind(hash)
    .first<{ purpose: string; code_challenge: string; user_id: string | null; payload_enc: string | null; expires_at: number }>()
  if (!row || row.purpose !== purpose || row.expires_at < Date.now()) return null
  return row
}

/** Delete expired auth rows (cron). */
export const cleanupAuth = async (env: Env) => {
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_otps WHERE expires_at < ?').bind(now - DAY),
    env.DB.prepare('DELETE FROM auth_codes WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(now - 3600e3),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 2 * DAY),
    env.DB.prepare('DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < ?) OR expires_at < ?').bind(now - 30 * DAY, now - 30 * DAY),
  ])
}
