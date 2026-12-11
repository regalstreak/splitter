import { isValidVpa, type SplitHints } from '@splitter/core'
import { parseStoreId, userStoreId } from '@splitter/schema/ids'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'

import {
  authenticate,
  AuthError,
  createSession,
  emailConfigured,
  enforceRateLimit,
  issueAuthCode,
  rateLimit,
  listIdentities,
  listSessions,
  resolveIdentity,
  revokeAllSessions,
  revokeSession,
  startEmailOtp,
  takeAuthCode,
  verifyAppleToken,
  verifyEmailOtp,
  type Device,
} from './auth.ts'
import {
  ackInbox,
  addGroupMember,
  createUser,
  deleteMailConnection,
  deleteUserData,
  getGroup,
  getGroupByInvite,
  getMailConnection,
  getMailConnectionsByEmail,
  getUser,
  ensureGroupAccess,
  isGroupMember,
  listUserGroups,
  pendingInbox,
  peekOAuthState,
  refreshInviteIfStale,
  removeGroupMember,
  rotateInvite,
  saveOAuthState,
  type OAuthClient,
  savePushToken,
  setGroupName,
  takeOAuthState,
  updateUser,
  upsertMailConnection,
  type UserRow,
} from './db.ts'
import { isDev, type Env, webUrl } from './env.ts'
import { backfill, decodeIdToken, exchangeCode, getProfile, GMAIL_SCOPE, gmailConnectEnabled, googleConfigured, revokeMailConnection, startWatch, syncHistory } from './gmail.ts'
import { isAuthenticViaMx, verifyMxRequest, verifyPubSubRequest } from './inbound-auth.ts'
import { deliverInbound } from './inbound-mail.ts'
import { consentInfo, decideConsent, listConnections, revokeAllConnections, startAuthorize } from './oauth.ts'
import { registerPages } from './pages.ts'
import { storeClient } from './store-client.ts'
import { ingestEmail, notifyTxn, type InboxTxn } from './ingest.ts'
import { decrypt, encrypt, newInboundToken, randomToken, verifyPkce } from './security.ts'
import { syncStub } from './sync.ts'
import { authStateOf, backfillLedgers, commit, currentVersion, rowsPage, rowsSince } from './scopes.ts'
import { notifyGroupActivity } from './group-notify.ts'
import { groupScope, parseScope, userScope, type Command } from '@splitter/schema'

type Vars = { userId: string; sessionId: string }
type Ctx = Context<{ Bindings: Env; Variables: Vars }>

export const app = new Hono<{ Bindings: Env; Variables: Vars }>()

app.use('*', secureHeaders())
// Bearer-token API (no cookies), so CORS only needs to admit the configured web origins.
app.use('*', (c, next) => {
  const allowed = (c.env.WEB_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)
  if (!allowed.length) return next()
  // credentials only matter for /oauth/consent: the MCP consent cookie (SameSite=Lax, this host) is
  // sent by the web app on gosplitter.com because the two are the same site
  return cors({ origin: (o) => (allowed.includes(o) ? o : null), allowHeaders: ['authorization', 'content-type'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], credentials: true, maxAge: 600 })(c, next)
})
const smallBodies = bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: 'Request too large' }, 413) })
// Raw emails from our MX can be bigger (HTML alerts); the MX caps them at 900 KB.
const mailBodies = bodyLimit({ maxSize: 1_000_000, onError: (c) => c.json({ error: 'Request too large' }, 413) })
app.use('*', (c, next) => (c.req.path === '/inbound/mail' ? mailBodies(c, next) : smallBodies(c, next)))

const publicUser = (u: UserRow, env: Env) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  upiVpa: u.upi_vpa,
  forwardingAddress: `t_${u.inbound_token}@${env.INBOUND_EMAIL_DOMAIN}`,
  notifyMinAmount: u.notify_min_amount,
})

app.onError((err, c) => {
  if (err instanceof AuthError) return c.json({ error: err.message }, err.status)
  const ref = crypto.randomUUID().slice(0, 8)
  console.error('unhandled', ref, err)
  return c.json({ error: `Something went wrong (ref ${ref})` }, 500)
})

registerPages(app)

app.notFound((c) => c.json({ error: 'Not found' }, 404))

const ipOf = (c: Ctx) => c.req.header('cf-connecting-ip') ?? 'local'

/** Parse a JSON body; malformed JSON is a 400, not a 500. */
const body = async <T>(c: Ctx): Promise<Partial<T>> => {
  try {
    const v = await c.req.json<T>()
    return v && typeof v === 'object' ? v : {}
  } catch {
    throw new AuthError('Invalid request body')
  }
}

const deviceOf = (b: { device?: Device }): Device => ({
  name: typeof b.device?.name === 'string' ? b.device.name : undefined,
  platform: typeof b.device?.platform === 'string' ? b.device.platform : undefined,
})

app.get('/', (c) =>
  c.json({
    ok: true,
    service: 'splitter',
    dev: isDev(c.env),
    auth: {
      email: emailConfigured(c.env),
      google: googleConfigured(c.env),
      apple: Boolean(c.env.APPLE_AUDIENCES),
      devSignup: isDev(c.env),
    },
    // kept for older app builds
    googleConfigured: googleConfigured(c.env),
  }),
)

// ---- auth middleware --------------------------------------------------------------------------

/** Bearer session tokens only (never query strings: URLs end up in logs). */
const auth = async (c: Ctx, next: () => Promise<void>) => {
  const header = c.req.header('authorization') ?? ''
  const session = header.startsWith('Bearer ') ? await authenticate(c.env, header.slice(7)) : null
  if (!session) return c.json({ error: 'Your session has expired. Sign in again.' }, 401)
  c.set('userId', session.userId)
  c.set('sessionId', session.sessionId)
  await next()
}

const signedIn = async (c: Ctx, user: UserRow, device: Device, isNew: boolean) => {
  const { token } = await createSession(c.env, user.id, device)
  return c.json({ token, user: publicUser(user, c.env), isNew })
}

// ---- sign in: email code ----------------------------------------------------------------------

app.post('/auth/email/start', async (c) => {
  const b = await body<{ email: string }>(c)
  const res = await startEmailOtp(c.env, String(b.email ?? ''), ipOf(c))
  return c.json({ ok: true, ...(isDev(c.env) ? res : {}) })
})

app.post('/auth/email/verify', async (c) => {
  const b = await body<{ email: string; code: string; name?: string; device?: Device }>(c)
  const identity = await verifyEmailOtp(c.env, String(b.email ?? ''), String(b.code ?? ''), ipOf(c))
  const { user, isNew } = await resolveIdentity(c.env, { ...identity, name: typeof b.name === 'string' ? b.name : null })
  return signedIn(c, user, deviceOf(b), isNew)
})

// ---- sign in: Apple ---------------------------------------------------------------------------

app.post('/auth/apple', async (c) => {
  await enforceRateLimit(c.env, `apple-ip:${ipOf(c)}`, 30, 3600e3)
  const b = await body<{ identityToken: string; nonce: string; name?: string | null; device?: Device }>(c)
  const identity = await verifyAppleToken(c.env, String(b.identityToken ?? ''), String(b.nonce ?? ''), typeof b.name === 'string' ? b.name : null)
  const { user, isNew } = await resolveIdentity(c.env, identity)
  return signedIn(c, user, deviceOf(b), isNew)
})

// ---- sign in: Google (browser OAuth → one-time code → PKCE exchange) ---------------------------

const redirectUri = (env: Env) => `${env.PUBLIC_URL}/auth/google/callback`
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/
/** 'web' or the phone app. An enum, never a URL, so the callback can't be pointed elsewhere. */
const clientOf = (v: unknown): OAuthClient => (v === 'web' ? 'web' : 'app')

const googleAuthUrl = (env: Env, state: string, mode: 'signin' | 'gmail') => {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(env),
    response_type: 'code',
    scope: mode === 'gmail' ? `openid email ${GMAIL_SCOPE}` : 'openid email profile',
    state,
    ...(mode === 'gmail' ? { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' } : { prompt: 'select_account' }),
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

/** Sign-in start. The app passes a PKCE challenge; only the app holding the verifier can finish. */
app.get('/auth/google/start', async (c) => {
  if (!googleConfigured(c.env)) return c.text('Google sign-in is not configured on this server.', 501)
  const challenge = c.req.query('code_challenge') ?? ''
  if (!CHALLENGE_RE.test(challenge)) return c.text('Bad request', 400)
  await enforceRateLimit(c.env, `google-start:${ipOf(c)}`, 30, 3600e3)
  const state = randomToken(24)
  await saveOAuthState(c.env, { state, userId: null, mode: 'signin', codeChallenge: challenge, client: clientOf(c.req.query('client')) })
  return c.redirect(googleAuthUrl(c.env, state, 'signin'))
})

/** Gmail linking continues a pre-authorised state created by POST /mail/gmail/link. */
app.get('/auth/google/continue', async (c) => {
  const st = await peekOAuthState(c.env, c.req.query('state') ?? '')
  if (!st || st.mode !== 'gmail') return c.text('This link has expired. Start again from the app.', 400)
  return c.redirect(googleAuthUrl(c.env, st.state, 'gmail'))
})

/**
 * Back to whichever client started the flow: the phone app's scheme, or this server's own
 * /oauth/done page for the web app (same origin; the opener tab holds the PKCE verifier).
 * Never a URL taken from the request.
 */
const backTo = (c: Ctx, client: OAuthClient) => (path: 'auth' | 'mail', params: Record<string, string>) =>
  c.redirect(client === 'web' ? `${webUrl(c.env)}/oauth/done?${new URLSearchParams({ ...params, flow: path })}` : `${c.env.APP_SCHEME}://${path}?${new URLSearchParams(params)}`)

app.get('/auth/google/callback', async (c) => {
  const state = await takeOAuthState(c.env, c.req.query('state') ?? '')
  if (!state) return c.text('This sign-in link has expired. Start again from the app.', 400)
  const toApp = backTo(c, state.client)
  const path = state.mode === 'gmail' ? 'mail' : 'auth'
  if (c.req.query('error')) return toApp(path, { error: 'cancelled' })
  const tokens = await exchangeCode(c.env, c.req.query('code') ?? '', redirectUri(c.env))
  const id = tokens.id_token ? decodeIdToken(c.env, tokens.id_token) : null
  if (!id) return toApp(path, { error: 'google_failed' })

  if (state.mode === 'signin') {
    const { user } = await resolveIdentity(c.env, { provider: 'google', subject: id.sub, email: id.email_verified ? (id.email ?? null) : null, name: id.name ?? id.given_name ?? null })
    const code = await issueAuthCode(c.env, { purpose: 'signin', codeChallenge: state.code_challenge, userId: user.id })
    return toApp('auth', { code })
  }

  // Gmail: nothing is stored against an account until the app that started this (same user,
  // holding the PKCE verifier) completes it.
  if (!tokens.refresh_token) return toApp('mail', { error: 'no_refresh_token' })
  if (!tokens.scope.split(' ').includes(GMAIL_SCOPE)) return toApp('mail', { error: 'gmail_permission_missing' })
  const payloadEnc = await encrypt(c.env, JSON.stringify({ refreshToken: tokens.refresh_token, accessToken: tokens.access_token }))
  const code = await issueAuthCode(c.env, { purpose: 'gmail', codeChallenge: state.code_challenge, userId: state.user_id, payloadEnc })
  return toApp('mail', { code })
})

/** Finish sign-in: one-time code + PKCE verifier → session. */
app.post('/auth/exchange', async (c) => {
  const b = await body<{ code: string; codeVerifier: string; device?: Device }>(c)
  const row = await takeAuthCode(c.env, String(b.code ?? ''), 'signin')
  if (!row || !row.user_id || !(await verifyPkce(String(b.codeVerifier ?? ''), row.code_challenge))) throw new AuthError('Sign-in expired. Try again.', 401)
  const user = await getUser(c.env, row.user_id)
  if (!user) throw new AuthError('Account not found', 404)
  return signedIn(c, user, deviceOf(b), false)
})

// ---- dev-only test accounts -------------------------------------------------------------------

/**
 * Name-only test accounts. LOCAL DEV ONLY: no proof of identity and no recovery, so this is never
 * reachable on a deployed server (DEV_MODE comes from .dev.vars, not from wrangler.jsonc).
 */
app.post('/auth/signup', async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'Not found' }, 404)
  const b = await body<{ name: string; email?: string; upiVpa?: string }>(c)
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!name) return c.json({ error: 'Name is required' }, 400)
  if (b.upiVpa && !isValidVpa(b.upiVpa)) return c.json({ error: 'That UPI ID looks wrong' }, 400)
  const user = await createUser(c.env, { name: name.slice(0, 60), upiVpa: b.upiVpa?.trim() || null })
  return signedIn(c, user, { name: 'dev', platform: 'dev' }, true)
})

// ---- sessions ---------------------------------------------------------------------------------

app.get('/auth/sessions', auth, async (c) => {
  const rows = await listSessions(c.env, c.get('userId'))
  return c.json({
    sessions: rows.map((s) => ({ id: s.id, deviceName: s.device_name, platform: s.platform, createdAt: s.created_at, lastUsedAt: s.last_used_at, current: s.id === c.get('sessionId') })),
  })
})

app.delete('/auth/sessions/:id', auth, async (c) => {
  await revokeSession(c.env, c.get('userId'), c.req.param('id')!)
  return c.json({ ok: true })
})

app.post('/auth/logout', auth, async (c) => {
  await revokeSession(c.env, c.get('userId'), c.get('sessionId'))
  return c.json({ ok: true })
})

app.post('/auth/logout-all', auth, async (c) => {
  await revokeAllSessions(c.env, c.get('userId'), c.get('sessionId'))
  return c.json({ ok: true })
})

// ---- me ---------------------------------------------------------------------------------------

app.get('/me', auth, async (c) => {
  const user = await getUser(c.env, c.get('userId'))
  if (!user) return c.json({ error: 'Account not found' }, 404)
  return c.json({ user: publicUser(user, c.env), identities: await listIdentities(c.env, user.id), googleConfigured: googleConfigured(c.env), dev: isDev(c.env) })
})

app.patch('/me', auth, async (c) => {
  const b = await body<{ name?: string; upiVpa?: string | null; notifyMinAmount?: number }>(c)
  if (b.upiVpa && (typeof b.upiVpa !== 'string' || !isValidVpa(b.upiVpa))) return c.json({ error: 'That UPI ID looks wrong' }, 400)
  await updateUser(c.env, c.get('userId'), {
    ...(typeof b.name === 'string' && b.name.trim() ? { name: b.name.trim().slice(0, 60) } : {}),
    ...(b.upiVpa !== undefined ? { upi_vpa: (b.upiVpa as string | null)?.trim() || null } : {}),
    ...(typeof b.notifyMinAmount === 'number' && Number.isFinite(b.notifyMinAmount) ? { notify_min_amount: Math.max(0, Math.min(1e9, Math.round(b.notifyMinAmount))) } : {}),
  })
  return c.json({ ok: true })
})

const PUSH_TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/

app.put('/me/push-token', auth, async (c) => {
  const b = await body<{ token: string; platform: string }>(c)
  const token = String(b.token ?? '')
  if (!PUSH_TOKEN_RE.test(token)) return c.json({ error: 'Invalid push token' }, 400)
  await savePushToken(c.env, c.get('userId'), c.get('sessionId'), token, String(b.platform ?? 'unknown').slice(0, 20))
  return c.json({ ok: true })
})

app.put('/me/hints', auth, async (c) => {
  const hints = await body<SplitHints>(c)
  const json = JSON.stringify(hints)
  if (json.length > 60_000) return c.json({ error: 'hints too large' }, 413)
  await updateUser(c.env, c.get('userId'), { hints_json: json })
  return c.json({ ok: true })
})

/**
 * Delete the account: revoke Gmail, erase server data and the user's private store, sign out
 * everywhere. Shared group history stays with the other members (shown under the old name).
 */
app.delete('/me', auth, async (c) => {
  const userId = c.get('userId')
  const b = await body<{ confirm: string }>(c)
  if (b.confirm !== 'DELETE') return c.json({ error: 'Confirmation required' }, 400)
  const gmail = await getMailConnection(c.env, userId)
  if (gmail) await revokeMailConnection(c.env, gmail)
  const groups = (await listUserGroups(c.env, userId)).results
  await Promise.all(groups.map((g) => syncStub(c.env, `group-${g.id}`).kickUser(userId).catch(() => {})))
  await syncStub(c.env, userStoreId(userId))
    .wipe()
    .catch((e) => console.error('user store wipe failed', userId, e))
  // connected assistants lose access, and the server-side copies they used are erased
  await revokeAllConnections(c.env, userId).catch((e) => console.error('mcp revoke failed', userId, e))
  await Promise.all(
    [userStoreId(userId), ...groups.map((g) => `group-${g.id}`)].map((sid) =>
      storeClient(c.env, userId, sid)
        .wipe()
        .catch(() => {}),
    ),
  )
  await c.env.DB.batch(
    ['scope_rows', 'scope_versions', 'applied_commands'].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE scope = ?`).bind(userScope(userId))),
  )
  await deleteUserData(c.env, userId)
  return c.json({ ok: true })
})

// ---- AI assistants (MCP over OAuth) --------------------------------------------------------------

app.get('/oauth/authorize', (c) => startAuthorize(c.req.raw, c.env))

app.get('/oauth/consent', auth, async (c) => {
  const info = await consentInfo(c.env, c.req.query('handle') ?? '')
  return info ? c.json(info) : c.json({ error: 'This request expired. Start connecting again from your assistant.' }, 404)
})

app.post('/oauth/consent', auth, async (c) => {
  const b = await body<{ handle: string; approve: boolean; allowChanges: boolean }>(c)
  const out = await decideConsent(c.req.raw, c.env, c.get('userId'), String(b.handle ?? ''), { approve: b.approve === true, allowChanges: b.allowChanges !== false })
  if ('error' in out) return c.json({ error: out.error }, 400)
  const res = c.json({ redirectTo: out.redirectTo })
  out.headers.forEach((v, k) => {
    if (k.toLowerCase() === 'set-cookie') res.headers.append(k, v)
  })
  return res
})

app.get('/connections', auth, async (c) => c.json({ mcpUrl: `${c.env.PUBLIC_URL}/mcp`, connections: await listConnections(c.env, c.get('userId')) }))

app.delete('/connections/:id', auth, async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id') ?? ''
  if (!(await listConnections(c.env, userId)).some((x) => x.id === id)) return c.json({ error: 'Not found' }, 404)
  await c.env.OAUTH_PROVIDER.revokeGrant(id, userId)
  return c.json({ ok: true })
})

// ---- groups -----------------------------------------------------------------------------------

app.get('/groups', auth, async (c) => {
  const userId = c.get('userId')
  // Groups this user was removed from (their member slot is marked removed and access is gone).
  const removed = await c.env.DB.prepare(
    'SELECT DISTINCT s.group_id AS id FROM group_member_slots s WHERE s.user_id = ? AND s.removed = 1 AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = s.group_id AND m.user_id = s.user_id)',
  )
    .bind(userId)
    .all<{ id: string }>()
  return c.json({ groups: (await listUserGroups(c.env, userId)).results, removed: removed.results.map((r) => r.id) })
})

const memberGroup = async (c: Ctx) => {
  const groupId = c.req.param('id')!
  if (!parseStoreId(`group-${groupId}`) || !(await isGroupMember(c.env, groupId, c.get('userId')))) throw new AuthError('Not a member of this group', 403)
  const group = await getGroup(c.env, groupId)
  if (!group) throw new AuthError('Group not found', 404)
  return group
}

app.get('/groups/:id/invite', auth, async (c) => {
  const group = await refreshInviteIfStale(c.env, await memberGroup(c))
  const name = c.req.query('name')
  if (name) await setGroupName(c.env, group.id, name.slice(0, 80))
  return c.json({
    code: group.invite_code,
    expiresAt: group.invite_expires_at,
    url: `${webUrl(c.env)}/j/${group.invite_code}`,
    appUrl: `${c.env.APP_SCHEME}://join/${group.invite_code}`,
  })
})

/** Invalidate the current invite (e.g. it was shared somewhere public). Group creator only. */
app.post('/groups/:id/invite/rotate', auth, async (c) => {
  const group = await memberGroup(c)
  if (group.created_by !== c.get('userId')) throw new AuthError('Only the group creator can reset the invite', 403)
  const { code, expires } = await rotateInvite(c.env, group.id)
  return c.json({ code, expiresAt: expires, url: `${c.env.PUBLIC_URL}/j/${code}`, appUrl: `${c.env.APP_SCHEME}://join/${code}` })
})

/**
 * Public: the group name behind an invite code, so a signed-out invitee sees what they're joining
 * while they sign up. Codes are random and short-lived; rate-limited per IP against guessing.
 */
app.get('/invites/:code', async (c) => {
  await enforceRateLimit(c.env, `invite-peek:${ipOf(c)}`, 30, 3600e3)
  const group = await getGroupByInvite(c.env, String(c.req.param('code') ?? '').slice(0, 16))
  if (!group) return c.json({ error: 'That invite code is not valid or has expired' }, 404)
  return c.json({ name: group.name })
})

app.post('/groups/join', auth, async (c) => {
  const userId = c.get('userId')
  await enforceRateLimit(c.env, `join-user:${userId}`, 20, 3600e3)
  await enforceRateLimit(c.env, `join-ip:${ipOf(c)}`, 60, 3600e3)
  const b = await body<{ code: string }>(c)
  const group = await getGroupByInvite(c.env, String(b.code ?? '').trim())
  if (!group) return c.json({ error: 'That invite code is not valid or has expired' }, 404)
  await addGroupMember(c.env, group.id, userId)
  return c.json({ groupId: group.id, name: group.name })
})

app.delete('/groups/:id/membership', auth, async (c) => {
  const groupId = c.req.param('id')!
  await removeGroupMember(c.env, groupId, c.get('userId'))
  await syncStub(c.env, `group-${groupId}`)
    .kickUser(c.get('userId'))
    .catch(() => {})
  return c.json({ ok: true })
})

// Invite landing page for people opening the link in a browser.

// ---- inbox (parsed transactions waiting to be pulled into the user's LiveStore) --------------

app.get('/inbox', auth, async (c) => {
  const rows = await pendingInbox(c.env, c.get('userId'))
  return c.json({ items: rows.map((r) => JSON.parse(r.txn_json) as InboxTxn) })
})

/** One inbox transaction, as the server parsed it (the app re-checks notification payloads here). */
app.get('/inbox/:id', auth, async (c) => {
  const row = await c.env.DB.prepare('SELECT txn_json FROM inbox WHERE id = ? AND user_id = ?').bind(c.req.param('id')!, c.get('userId')).first<{ txn_json: string }>()
  if (!row) return c.json({ error: 'Not found' }, 404)
  return c.json({ txn: JSON.parse(row.txn_json) as InboxTxn })
})

app.post('/inbox/ack', auth, async (c) => {
  const b = await body<{ ids: string[] }>(c)
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : []
  await ackInbox(c.env, c.get('userId'), ids)
  return c.json({ ok: true })
})

// ---- mail connections -------------------------------------------------------------------------

app.get('/mail', auth, async (c) => {
  const userId = c.get('userId')
  const [user, gmail, code] = await Promise.all([
    getUser(c.env, userId),
    getMailConnection(c.env, userId),
    c.env.DB.prepare('SELECT code, link, received_at FROM forwarding_codes WHERE user_id = ?').bind(userId).first<{ code: string; link: string | null; received_at: number }>(),
  ])
  return c.json({
    email: user!.email,
    googleConfigured: googleConfigured(c.env),
    gmailConnect: gmailConnectEnabled(c.env),
    gmail: gmail ? { email: gmail.email, status: gmail.status, lastSyncAt: gmail.last_sync_at, lastError: gmail.last_error, push: Boolean(gmail.watch_expires_at) } : null,
    forwarding: { address: `t_${user!.inbound_token}@${c.env.INBOUND_EMAIL_DOMAIN}`, confirmation: code ?? null, resetAt: user!.forwarding_reset_at ?? null, seenAt: user!.forward_seen_at ?? null },
  })
})

/**
 * Start mail-forwarding setup over with a fresh address: forget Gmail's confirmation code, issue a
 * new inbound token (mail to the old address is dropped from now on) and mark the time, so the
 * checklist shows again on every device.
 */
app.post('/mail/forwarding/reset', auth, async (c) => {
  const userId = c.get('userId')
  if (!(await rateLimit(c.env, `fwd-reset:${userId}`, 5, 864e5))) return c.json({ error: 'You’ve started over a few times today. Try again tomorrow.' }, 429)
  const now = Date.now()
  const token = newInboundToken()
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM forwarding_codes WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('UPDATE users SET inbound_token = ?, forwarding_reset_at = ?, updated_at = ? WHERE id = ?').bind(token, now, now, userId),
  ])
  return c.json({ address: `t_${token}@${c.env.INBOUND_EMAIL_DOMAIN}`, resetAt: now })
})

/** Step 1 of connecting Gmail: a short-lived, pre-authorised state bound to this user + PKCE. */
app.post('/mail/gmail/link', auth, async (c) => {
  if (!gmailConnectEnabled(c.env)) return c.json({ error: 'Connecting Gmail is turned off. Forward your bank alerts instead.' }, 501)
  const b = await body<{ codeChallenge: string; client?: string }>(c)
  const challenge = String(b.codeChallenge ?? '')
  if (!CHALLENGE_RE.test(challenge)) return c.json({ error: 'Bad request' }, 400)
  await enforceRateLimit(c.env, `gmail-link:${c.get('userId')}`, 10, 3600e3)
  const state = randomToken(24)
  await saveOAuthState(c.env, { state, userId: c.get('userId'), mode: 'gmail', codeChallenge: challenge, client: clientOf(b.client) })
  return c.json({ url: `${c.env.PUBLIC_URL}/auth/google/continue?state=${state}` })
})

/** Step 2: same user + PKCE verifier → store the Gmail connection. */
app.post('/mail/gmail/complete', auth, async (c) => {
  const userId = c.get('userId')
  const b = await body<{ code: string; codeVerifier: string }>(c)
  const row = await takeAuthCode(c.env, String(b.code ?? ''), 'gmail')
  if (!row || row.user_id !== userId || !row.payload_enc || !(await verifyPkce(String(b.codeVerifier ?? ''), row.code_challenge))) {
    throw new AuthError('This Gmail link has expired. Try connecting again.', 401)
  }
  const { refreshToken, accessToken } = JSON.parse(await decrypt(c.env, row.payload_enc)) as { refreshToken: string; accessToken: string }
  const profile = await getProfile(accessToken)
  const previous = await getMailConnection(c.env, userId)
  if (previous) await revokeMailConnection(c.env, previous)
  await upsertMailConnection(c.env, {
    user_id: userId,
    provider: 'gmail',
    email: profile.emailAddress,
    refresh_token_enc: await encrypt(c.env, refreshToken),
    history_id: profile.historyId,
  })
  if (c.env.GMAIL_PUBSUB_TOPIC) {
    const w = await startWatch(c.env, accessToken).catch((e) => (console.error('gmail watch failed', e), null))
    if (w) await c.env.DB.prepare('UPDATE mail_connections SET watch_expires_at = ? WHERE user_id = ? AND provider = ?').bind(Number(w.expiration), userId, 'gmail').run()
  }
  c.executionCtx.waitUntil(backfill(c.env, userId).catch((e) => console.error('backfill failed', e)))
  return c.json({ ok: true, email: profile.emailAddress })
})

app.post('/mail/sync', auth, async (c) => {
  await enforceRateLimit(c.env, `mail-sync:${c.get('userId')}`, 30, 3600e3)
  const results = await syncHistory(c.env, c.get('userId'), { notify: true })
  return c.json({ imported: results.filter((r) => r.status === 'imported').length })
})

/** Disconnect revokes the Google grant, not just our copy of it. */
app.delete('/mail/gmail', auth, async (c) => {
  const conn = await getMailConnection(c.env, c.get('userId'))
  if (conn) await revokeMailConnection(c.env, conn)
  await deleteMailConnection(c.env, c.get('userId'), 'gmail')
  return c.json({ ok: true })
})

/** Google Cloud Pub/Sub push endpoint for Gmail watch notifications (OIDC-authenticated). */
app.post('/gmail/push', async (c) => {
  if (!(await verifyPubSubRequest(c.env, c.req.header('authorization')))) return c.text('forbidden', 403)
  const b = await body<{ message?: { data?: string } }>(c)
  let data: { emailAddress?: string } | null = null
  try {
    data = b.message?.data ? (JSON.parse(atob(b.message.data)) as { emailAddress?: string }) : null
  } catch {
    data = null
  }
  if (!data?.emailAddress || typeof data.emailAddress !== 'string') return c.body(null, 204)
  const conns = await getMailConnectionsByEmail(c.env, data.emailAddress)
  c.executionCtx.waitUntil(Promise.all(conns.map((conn) => syncHistory(c.env, conn.user_id, { notify: true }).catch((e) => console.error('push sync failed', e)))))
  return c.body(null, 204)
})

/**
 * Inbound email from our own MX (infra/mx: Postfix → pipe.mjs). Body is the raw message; the MX's
 * authentication summary rides in a signed header. Always 2xx once the signature checks out, so
 * the MX never retries a message we chose to drop.
 */
app.post('/inbound/mail', async (c) => {
  const raw = await c.req.arrayBuffer()
  const verified = await verifyMxRequest(c.env.MX_INBOUND_SECRET, c.req.raw.headers, raw)
  if (!verified) return c.text('forbidden', 403)
  const outcome = await deliverInbound(c.env, verified.rcpt, raw, (from) => isAuthenticViaMx(verified.summary, from), 'mx')
  return c.json({ outcome })
})

// ---- dev helpers ------------------------------------------------------------------------------

/** Simulate a bank alert email (runs the real parse → inbox → push pipeline). */
app.post('/dev/ingest', auth, async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'Not found' }, 404)
  const b = await body<{ from: string; subject: string; text: string; notify?: boolean }>(c)
  const result = await ingestEmail(
    c.env,
    c.get('userId'),
    { messageId: `dev-${crypto.randomUUID()}`, from: String(b.from ?? ''), subject: String(b.subject ?? ''), text: String(b.text ?? ''), date: Date.now(), source: 'dev' },
    { notify: b.notify ?? true },
  )
  return c.json(result)
})

app.post('/dev/renotify/:id', auth, async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'Not found' }, 404)
  const row = await c.env.DB.prepare('SELECT txn_json FROM inbox WHERE id = ? AND user_id = ?').bind(c.req.param('id')!, c.get('userId')).first<{ txn_json: string }>()
  if (!row) return c.json({ error: 'not found' }, 404)
  return c.json({ notified: await notifyTxn(c.env, c.get('userId'), JSON.parse(row.txn_json)) })
})


// ---- data: server-authoritative scopes (groups and private user data) ---------------------------

/** Which scopes the caller may use. A never-seen group can be created by its first writer. */
const canAccess = async (c: Ctx, scope: string, opts: { create?: boolean } = {}) => {
  const userId = c.get('userId')
  const p = parseScope(scope)
  if (!p) return false
  if (p.kind === 'user') return p.id === userId
  if (!parseStoreId(`group-${p.id}`)) return false
  if (await isGroupMember(c.env, p.id, userId)) return true
  if (!opts.create || !(await rateLimit(c.env, `group-create:${userId}`, 30, 864e5))) return false
  return ensureGroupAccess(c.env, p.id, userId)
}

/**
 * GET /v2/sync?s=<scope>.<version>,…  → rows changed since each version.
 * One query for all versions; rows only for scopes that moved.
 */
app.get('/v2/sync', auth, async (c) => {
  const userId = c.get('userId')
  const wanted = String(c.req.query('s') ?? '')
    .split(',')
    .filter(Boolean)
    .slice(0, 100)
    .map((x) => {
      const i = x.lastIndexOf('.')
      return { scope: i > 0 ? x.slice(0, i) : x, since: i > 0 ? Number(x.slice(i + 1)) || 0 : 0 }
    })
  const memberOf = new Set(
    (await c.env.DB.prepare('SELECT group_id FROM group_members WHERE user_id = ?').bind(userId).all<{ group_id: string }>()).results.map((r) => r.group_id),
  )
  const allowed = wanted.filter(({ scope }) => {
    const p = parseScope(scope)
    return p && (p.kind === 'user' ? p.id === userId : memberOf.has(p.id))
  })
  const versions = new Map<string, number>()
  if (allowed.length) {
    const r = await c.env.DB.prepare(
      `SELECT scope, MAX(version) AS v FROM scope_versions WHERE scope IN (${allowed.map(() => '?').join(',')}) GROUP BY scope`,
    )
      .bind(...allowed.map((a) => a.scope))
      .all<{ scope: string; v: number }>()
    for (const x of r.results) versions.set(x.scope, x.v)
  }
  const out: Record<string, { version: number; rows?: { tbl: string; id: string; data: unknown }[]; reset?: boolean; denied?: boolean }> = {}
  for (const { scope, since } of wanted) {
    if (!allowed.some((a) => a.scope === scope)) {
      out[scope] = { version: 0, denied: true }
      continue
    }
    const version = versions.get(scope) ?? 0
    if (version === since) {
      out[scope] = { version }
      continue
    }
    // a client ahead of the server (data was reset) starts over
    const reset = since > version
    const rows = await rowsSince(c.env, scope, reset ? 0 : since)
    out[scope] = { version, reset: reset || undefined, rows: rows.map((r) => ({ tbl: r.tbl, id: r.id, data: r.data === null ? null : JSON.parse(r.data) })) }
  }
  return c.json({ scopes: out, groups: [...memberOf] })
})

/**
 * POST /v2/sync { scopes: [{ scope, since, after? }] } → rows changed since each version, paged.
 * At most SYNC_PAGE rows per response across all scopes; a scope with more left returns
 * `more: true` and a `cursor` to pass back as `after` (keeping the same `since`). `version` is only
 * final when `more` is not set. A years-old account downloads in pages instead of one huge reply.
 */
const SYNC_PAGE = 2000
app.post('/v2/sync', auth, bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
  const userId = c.get('userId')
  const b = await body<{ scopes: { scope: string; since?: number; after?: { v: number; tbl: string; id: string } | null }[] }>(c)
  const wanted = (Array.isArray(b.scopes) ? b.scopes : [])
    .filter((x) => x && typeof x.scope === 'string' && parseScope(x.scope))
    .slice(0, 200)
    .map((x) => ({
      scope: x.scope,
      since: Number.isSafeInteger(x.since) && x.since! > 0 ? x.since! : 0,
      after:
        x.after && Number.isSafeInteger(x.after.v) && typeof x.after.tbl === 'string' && typeof x.after.id === 'string' ? { v: x.after.v, tbl: x.after.tbl, id: x.after.id } : null,
    }))
  const memberOf = new Set(
    (await c.env.DB.prepare('SELECT group_id FROM group_members WHERE user_id = ?').bind(userId).all<{ group_id: string }>()).results.map((r) => r.group_id),
  )
  const allowed = (scope: string) => {
    const p = parseScope(scope)!
    return p.kind === 'user' ? p.id === userId : memberOf.has(p.id)
  }
  const versions = new Map<string, number>()
  const ok = wanted.filter((w) => allowed(w.scope)).map((w) => w.scope)
  for (let i = 0; i < ok.length; i += 90) {
    const part = ok.slice(i, i + 90)
    const r = await c.env.DB.prepare(`SELECT scope, MAX(version) AS v FROM scope_versions WHERE scope IN (${part.map(() => '?').join(',')}) GROUP BY scope`)
      .bind(...part)
      .all<{ scope: string; v: number }>()
    for (const x of r.results) versions.set(x.scope, x.v)
  }
  type Out = { version: number; rows?: { tbl: string; id: string; data: unknown }[]; more?: true; cursor?: { v: number; tbl: string; id: string }; reset?: true; denied?: true }
  const out: Record<string, Out> = {}
  let budget = SYNC_PAGE
  for (const w of wanted) {
    if (!allowed(w.scope)) {
      out[w.scope] = { version: 0, denied: true }
      continue
    }
    const current = versions.get(w.scope) ?? 0
    if (current === w.since && !w.after) {
      out[w.scope] = { version: current }
      continue
    }
    if (budget <= 0) continue // not this time: the client asks again
    // a client ahead of the server (data was reset) starts over
    const reset = w.since > current
    const page = await rowsPage(c.env, w.scope, reset ? 0 : w.since, reset ? null : w.after, budget)
    budget -= page.rows.length
    out[w.scope] = {
      version: page.version,
      rows: page.rows.map((r) => ({ tbl: r.tbl, id: r.id, data: r.data === null ? null : JSON.parse(r.data) })),
      ...(reset ? { reset: true as const } : {}),
      ...(page.more && page.cursor ? { more: true as const, cursor: page.cursor } : {}),
    }
  }
  return c.json({ scopes: out, groups: [...memberOf] })
})

/** POST /v2/commands { scope, commands: [{ id, name, args }] } → per-command result + new version. */
app.post('/v2/commands', auth, bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
  const userId = c.get('userId')
  const b = await body<{ scope: string; commands: Command[] }>(c)
  const scope = String(b.scope ?? '')
  const commands = (Array.isArray(b.commands) ? b.commands : [])
    .filter((x) => x && typeof x.id === 'string' && x.id.length >= 8 && x.id.length <= 64 && typeof x.name === 'string' && x.args && typeof x.args === 'object')
    .slice(0, 500)
  if (!commands.length) return c.json({ error: 'No commands' }, 400)
  const creating = commands[0]!.name === 'v1.GroupCreated'
  if (!(await canAccess(c, scope, { create: creating }))) return c.json({ error: 'Not a member of this group' }, 403)
  await enforceRateLimit(c.env, `commands:${userId}`, 600, 60e3)
  const outcome = await commit(c.env, scope, userId, commands)
  const p = parseScope(scope)!
  if (p.kind === 'group' && outcome.applied.length) {
    // after the write is stored: tell the other people involved
    const groupName = outcome.applied.find((x) => x.name === 'v1.GroupCreated' || (x.name === 'v1.GroupUpdated' && x.args.name))?.args.name
    if (typeof groupName === 'string') await setGroupName(c.env, p.id, groupName.slice(0, 80)).catch(() => {})
    c.executionCtx.waitUntil(
      notifyGroupActivity(c.env, p.id, userId, outcome.applied, authStateOf(outcome.doc)).catch((e) => console.error('group notify failed', e)),
    )
  }
  return c.json({ version: outcome.version, results: outcome.results })
})

/** Current version of one scope (cheap check). */
app.get('/v2/version/:scope', auth, async (c) => {
  const scope = c.req.param('scope')!
  if (!(await canAccess(c, scope))) return c.json({ error: 'Forbidden' }, 403)
  return c.json({ version: await currentVersion(c.env, scope) })
})


// ---- admin: one-off LiveStore → D1 migration ------------------------------------------------------

/**
 * POST /admin/migrate?kind=group|user&offset=0&limit=20[&force=1]
 * Replays each store's LiveStore event history (from its sync Durable Object) into its D1 scope.
 * Skips scopes that already have data unless force=1. Header: x-admin-secret.
 */
/** POST /admin/backfill-ledgers?offset=0&limit=50 — running balances for groups that predate them. */
app.post('/admin/backfill-ledgers', async (c) => {
  const secret = c.env.ADMIN_SECRET
  if (!secret || c.req.header('x-admin-secret') !== secret) return c.json({ error: 'Not found' }, 404)
  const offset = Number(c.req.query('offset') ?? 0) || 0
  const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, 100)
  return c.json(await backfillLedgers(c.env, offset, limit))
})

app.post('/admin/migrate', async (c) => {
  const secret = c.env.ADMIN_SECRET
  if (!secret || c.req.header('x-admin-secret') !== secret) return c.json({ error: 'Not found' }, 404)
  const kind = c.req.query('kind') === 'user' ? 'user' : 'group'
  const offset = Number(c.req.query('offset') ?? 0) || 0
  const limit = Math.min(Number(c.req.query('limit') ?? 20) || 20, 50)
  const force = c.req.query('force') === '1'
  const ids = (
    await c.env.DB.prepare(`SELECT id FROM ${kind === 'group' ? 'groups_registry' : 'users'} ORDER BY id LIMIT ? OFFSET ?`).bind(limit, offset).all<{ id: string }>()
  ).results.map((r) => r.id)
  const done: { id: string; events: number; version?: number; skipped?: string }[] = []
  for (const id of ids) {
    const scope = kind === 'group' ? groupScope(id) : userScope(id)
    if (!force && (await currentVersion(c.env, scope)) > 0) {
      done.push({ id, events: 0, skipped: 'already migrated' })
      continue
    }
    const events = await syncStub(c.env, `${kind}-${id}`).exportEvents()
    if (!events.length) {
      done.push({ id, events: 0, skipped: 'empty' })
      continue
    }
    const out = await commit(c.env, scope, 'system', events.map((e) => ({ id: `lv-${e.seq}`, name: e.name, args: e.args })), { trusted: true })
    done.push({ id, events: events.length, version: out.version })
  }
  return c.json({ kind, offset, count: ids.length, next: ids.length === limit ? offset + limit : null, done })
})
