import { isValidVpa, type SplitHints } from '@splitter/core'
import { Hono, type Context } from 'hono'

import {
  ackInbox,
  addGroupMember,
  createUser,
  deleteMailConnection,
  ensureGroupAccess,
  getGroup,
  getGroupByInvite,
  getMailConnection,
  getMailConnectionsByEmail,
  getUser,
  getUserByGoogleSub,
  listUserGroups,
  pendingInbox,
  removeGroupMember,
  saveOAuthState,
  savePushToken,
  setGroupName,
  takeOAuthState,
  updateUser,
  upsertMailConnection,
  type UserRow,
} from './db.ts'
import { isDev, type Env } from './env.ts'
import { backfill, decodeIdToken, exchangeCode, getProfile, GMAIL_SCOPE, googleConfigured, startWatch, syncHistory } from './gmail.ts'
import { ingestEmail, notifyTxn, type InboxTxn } from './ingest.ts'
import { encrypt, randomToken, signToken, verifyToken } from './security.ts'

type Vars = { userId: string }
type Ctx = Context<{ Bindings: Env; Variables: Vars }>

export const app = new Hono<{ Bindings: Env; Variables: Vars }>()

const publicUser = (u: UserRow, env: Env) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  upiVpa: u.upi_vpa,
  forwardingAddress: `t_${u.inbound_token}@${env.INBOUND_EMAIL_DOMAIN}`,
  notifyMinAmount: u.notify_min_amount,
})

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: err.message }, 500)
})

app.get('/', (c) => c.json({ ok: true, service: 'splitter', dev: isDev(c.env), googleConfigured: googleConfigured(c.env) }))

// ---- auth -----------------------------------------------------------------------------------

const auth = async (c: Ctx, next: () => Promise<void>) => {
  const header = c.req.header('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : c.req.query('token')
  if (!token) return c.json({ error: 'Unauthorized' }, 401)
  try {
    c.set('userId', await verifyToken(c.env, token))
  } catch {
    return c.json({ error: 'Invalid token' }, 401)
  }
  await next()
}

/**
 * Name-only test accounts. LOCAL DEV ONLY: there is no proof of identity and no recovery, so this
 * must never be reachable on a deployed server. Real sign-in goes through a verified identity.
 */
app.post('/auth/signup', async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'Test signup is disabled. Sign in with a verified account.' }, 403)
  const body = await c.req.json<{ name?: string; email?: string; upiVpa?: string }>()
  const name = body.name?.trim()
  if (!name) return c.json({ error: 'Name is required' }, 400)
  if (body.upiVpa && !isValidVpa(body.upiVpa)) return c.json({ error: 'That UPI ID looks wrong' }, 400)
  const user = await createUser(c.env, { name: name.slice(0, 60), email: body.email?.trim() || null, upiVpa: body.upiVpa?.trim() || null })
  return c.json({ token: await signToken(c.env, user.id), user: publicUser(user, c.env) })
})

const redirectUri = (env: Env) => `${env.PUBLIC_URL}/auth/google/callback`

app.get('/auth/google/start', async (c) => {
  if (!googleConfigured(c.env)) return c.text('Google sign-in is not configured on this server (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).', 501)
  const mode = c.req.query('mode') === 'gmail' ? 'gmail' : 'signin'
  const appRedirect = c.req.query('redirect') ?? `${c.env.APP_SCHEME}://auth`
  let userId: string | null = null
  const token = c.req.query('token')
  if (token) userId = await verifyToken(c.env, token).catch(() => null)
  if (mode === 'gmail' && !userId) return c.text('Sign in first', 401)
  const state = randomToken(16)
  await saveOAuthState(c.env, { state, userId, mode, appRedirect })
  const scope = mode === 'gmail' ? `openid email profile ${GMAIL_SCOPE}` : 'openid email profile'
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(c.env),
    response_type: 'code',
    scope,
    state,
    include_granted_scopes: 'true',
    ...(mode === 'gmail' ? { access_type: 'offline', prompt: 'consent' } : { prompt: 'select_account' }),
  })
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
})

app.get('/auth/google/callback', async (c) => {
  const state = await takeOAuthState(c.env, c.req.query('state') ?? '')
  const back = (params: Record<string, string>) => {
    const target = new URL(state?.app_redirect ?? `${c.env.APP_SCHEME}://auth`)
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v)
    return c.redirect(target.toString())
  }
  if (!state) return c.text('Login expired, please try again.', 400)
  if (c.req.query('error')) return back({ error: c.req.query('error')! })
  const tokens = await exchangeCode(c.env, c.req.query('code') ?? '', redirectUri(c.env))
  const id = tokens.id_token ? decodeIdToken(tokens.id_token) : null
  if (!id) return back({ error: 'no_id_token' })

  if (state.mode === 'signin') {
    let user = await getUserByGoogleSub(c.env, id.sub)
    if (!user && state.user_id) {
      // link Google to the current (name-only) account
      await updateUser(c.env, state.user_id, { google_sub: id.sub, email: id.email ?? null })
      user = await getUser(c.env, state.user_id)
    }
    if (!user) user = await createUser(c.env, { name: id.name ?? id.given_name ?? id.email?.split('@')[0] ?? 'You', email: id.email ?? null, googleSub: id.sub })
    return back({ token: await signToken(c.env, user.id), userId: user.id, name: user.name })
  }

  // mode === 'gmail'
  const userId = state.user_id!
  if (!tokens.refresh_token) return back({ error: 'no_refresh_token' })
  if (!tokens.scope.includes(GMAIL_SCOPE)) return back({ error: 'gmail_permission_missing' })
  const profile = await getProfile(tokens.access_token)
  await upsertMailConnection(c.env, {
    user_id: userId,
    provider: 'gmail',
    email: profile.emailAddress,
    refresh_token_enc: await encrypt(c.env, tokens.refresh_token),
    history_id: profile.historyId,
  })
  if (c.env.GMAIL_PUBSUB_TOPIC) {
    const w = await startWatch(c.env, tokens.access_token).catch((e) => (console.error(e), null))
    if (w) await c.env.DB.prepare('UPDATE mail_connections SET watch_expires_at = ? WHERE user_id = ? AND provider = ?').bind(Number(w.expiration), userId, 'gmail').run()
  }
  c.executionCtx.waitUntil(backfill(c.env, userId).catch((e) => console.error('backfill failed', e)))
  return back({ gmail: 'connected', email: profile.emailAddress })
})

// ---- me -------------------------------------------------------------------------------------

app.get('/me', auth, async (c) => {
  const user = await getUser(c.env, c.get('userId'))
  if (!user) return c.json({ error: 'Account not found' }, 404)
  return c.json({ user: publicUser(user, c.env), googleConfigured: googleConfigured(c.env), dev: isDev(c.env) })
})

app.patch('/me', auth, async (c) => {
  const body = await c.req.json<{ name?: string; upiVpa?: string | null; notifyMinAmount?: number }>()
  if (body.upiVpa && !isValidVpa(body.upiVpa)) return c.json({ error: 'That UPI ID looks wrong' }, 400)
  await updateUser(c.env, c.get('userId'), {
    ...(body.name ? { name: body.name.trim().slice(0, 60) } : {}),
    ...(body.upiVpa !== undefined ? { upi_vpa: body.upiVpa?.trim() || null } : {}),
    ...(typeof body.notifyMinAmount === 'number' ? { notify_min_amount: Math.max(0, Math.round(body.notifyMinAmount)) } : {}),
  })
  return c.json({ ok: true })
})

app.put('/me/push-token', auth, async (c) => {
  const { token, platform } = await c.req.json<{ token: string; platform: string }>()
  if (!token) return c.json({ error: 'token required' }, 400)
  await savePushToken(c.env, c.get('userId'), token, platform ?? 'unknown')
  return c.json({ ok: true })
})

app.put('/me/hints', auth, async (c) => {
  const hints = await c.req.json<SplitHints>()
  const json = JSON.stringify(hints)
  if (json.length > 60_000) return c.json({ error: 'hints too large' }, 413)
  await updateUser(c.env, c.get('userId'), { hints_json: json })
  return c.json({ ok: true })
})

// ---- groups ---------------------------------------------------------------------------------

app.get('/groups', auth, async (c) => c.json({ groups: (await listUserGroups(c.env, c.get('userId'))).results }))

app.get('/groups/:id/invite', auth, async (c) => {
  const groupId = c.req.param('id')!
  if (!(await ensureGroupAccess(c.env, groupId, c.get('userId')))) return c.json({ error: 'Not a member' }, 403)
  const name = c.req.query('name')
  if (name) await setGroupName(c.env, groupId, name.slice(0, 80))
  const group = await getGroup(c.env, groupId)
  return c.json({ code: group!.invite_code, url: `${c.env.PUBLIC_URL}/j/${group!.invite_code}`, appUrl: `${c.env.APP_SCHEME}://join/${group!.invite_code}` })
})

app.post('/groups/join', auth, async (c) => {
  const { code } = await c.req.json<{ code: string }>()
  const group = await getGroupByInvite(c.env, (code ?? '').trim())
  if (!group) return c.json({ error: 'That invite code is not valid' }, 404)
  await addGroupMember(c.env, group.id, c.get('userId'))
  return c.json({ groupId: group.id, name: group.name })
})

app.delete('/groups/:id/membership', auth, async (c) => {
  await removeGroupMember(c.env, c.req.param('id')!, c.get('userId'))
  return c.json({ ok: true })
})

// Invite landing page for people opening the link in a browser.
app.get('/j/:code', (c) => {
  const code = c.req.param('code')!.replace(/[^A-Za-z0-9]/g, '')
  const deep = `${c.env.APP_SCHEME}://join/${code}`
  return c.html(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Join on Splitter</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0A0A0B;color:#F5F5F7;font:16px -apple-system,system-ui,sans-serif}
.card{max-width:360px;padding:32px;text-align:center}a{display:inline-block;margin-top:24px;padding:14px 28px;border-radius:999px;background:#C8F560;color:#0A0A0B;font-weight:700;text-decoration:none}
code{font-size:28px;letter-spacing:4px;color:#C8F560}</style></head><body><div class="card"><h1>You're invited 🎉</h1>
<p>Open Splitter to join the group. Invite code:</p><code>${code}</code><br/><a href="${deep}">Open in Splitter</a></div>
<script>setTimeout(function(){location.href=${JSON.stringify(deep)}},300)</script></body></html>`)
})

// ---- inbox (parsed transactions waiting to be pulled into the user's LiveStore) --------------

app.get('/inbox', auth, async (c) => {
  const rows = await pendingInbox(c.env, c.get('userId'))
  return c.json({ items: rows.map((r) => JSON.parse(r.txn_json) as InboxTxn) })
})

app.post('/inbox/ack', auth, async (c) => {
  const { ids } = await c.req.json<{ ids: string[] }>()
  await ackInbox(c.env, c.get('userId'), (ids ?? []).slice(0, 500))
  return c.json({ ok: true })
})

// ---- mail connections -----------------------------------------------------------------------

app.get('/mail', auth, async (c) => {
  const userId = c.get('userId')
  const [user, gmail, code] = await Promise.all([
    getUser(c.env, userId),
    getMailConnection(c.env, userId),
    c.env.DB.prepare('SELECT code, link, received_at FROM forwarding_codes WHERE user_id = ?').bind(userId).first<{ code: string; link: string | null; received_at: number }>(),
  ])
  return c.json({
    googleConfigured: googleConfigured(c.env),
    gmail: gmail ? { email: gmail.email, status: gmail.status, lastSyncAt: gmail.last_sync_at, lastError: gmail.last_error, push: Boolean(gmail.watch_expires_at) } : null,
    forwarding: { address: `t_${user!.inbound_token}@${c.env.INBOUND_EMAIL_DOMAIN}`, confirmation: code ?? null },
  })
})

app.post('/mail/sync', auth, async (c) => {
  const results = await syncHistory(c.env, c.get('userId'), { notify: true })
  return c.json({ imported: results.filter((r) => r.status === 'imported').length })
})

app.delete('/mail/gmail', auth, async (c) => {
  await deleteMailConnection(c.env, c.get('userId'), 'gmail')
  return c.json({ ok: true })
})

/** Google Cloud Pub/Sub push subscription endpoint for Gmail watch notifications. */
app.post('/gmail/push', async (c) => {
  if (!c.env.PUBSUB_VERIFY_TOKEN || c.req.query('token') !== c.env.PUBSUB_VERIFY_TOKEN) return c.text('forbidden', 403)
  const body = await c.req.json<{ message?: { data?: string } }>()
  const data = body.message?.data ? (JSON.parse(atob(body.message.data)) as { emailAddress: string; historyId: string }) : null
  if (!data) return c.body(null, 204)
  const conns = await getMailConnectionsByEmail(c.env, data.emailAddress)
  c.executionCtx.waitUntil(Promise.all(conns.map((conn) => syncHistory(c.env, conn.user_id, { notify: true }).catch((e) => console.error('push sync failed', e)))))
  return c.body(null, 204)
})

// ---- dev helpers ----------------------------------------------------------------------------

/** Simulate a bank alert email (runs the real parse → inbox → push pipeline). */
app.post('/dev/ingest', auth, async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'dev mode only' }, 403)
  const body = await c.req.json<{ from: string; subject: string; text: string; notify?: boolean }>()
  const result = await ingestEmail(
    c.env,
    c.get('userId'),
    { messageId: `dev-${crypto.randomUUID()}`, from: body.from, subject: body.subject, text: body.text, date: Date.now(), source: 'dev' },
    { notify: body.notify ?? true },
  )
  return c.json(result)
})

app.post('/dev/renotify/:id', auth, async (c) => {
  if (!isDev(c.env)) return c.json({ error: 'dev mode only' }, 403)
  const row = await c.env.DB.prepare('SELECT txn_json FROM inbox WHERE id = ? AND user_id = ?').bind(c.req.param('id')!, c.get('userId')).first<{ txn_json: string }>()
  if (!row) return c.json({ error: 'not found' }, 404)
  return c.json({ notified: await notifyTxn(c.env, c.get('userId'), JSON.parse(row.txn_json)) })
})
