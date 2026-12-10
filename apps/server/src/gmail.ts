/**
 * Minimal Gmail REST client (no googleapis SDK — it doesn't run on Workers).
 * Scope: https://www.googleapis.com/auth/gmail.readonly
 */
import { gmailBankQuery, htmlToText, isBankSender, looksLikeTransaction } from '@splitter/core'

import { getMailConnection, updateMailConnection, type MailConnectionRow } from './db.ts'
import type { Env } from './env.ts'
import { ingestEmail, type IngestResult } from './ingest.ts'
import { decrypt } from './security.ts'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

export const googleConfigured = (env: Env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
/** Linking new Gmail accounts. Sign-in with Google never needs this (openid/email/profile only). */
export const gmailConnectEnabled = (env: Env) => googleConfigured(env) && env.GMAIL_CONNECT === '1'

export const exchangeCode = async (env: Env, code: string, redirectUri: string) => {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  if (!res.ok) {
    console.error('google token exchange failed', res.status, (await res.text()).slice(0, 200))
    throw new Error('Google token exchange failed')
  }
  return (await res.json()) as { access_token: string; refresh_token?: string; id_token?: string; expires_in: number; scope: string }
}

export type GoogleIdClaims = { sub: string; aud: string; iss: string; exp: number; email?: string; email_verified?: boolean; name?: string; given_name?: string }

/**
 * id_token straight from Google's token endpoint over TLS (we authenticated with our client secret),
 * so the signature need not be re-verified — but the claims still are.
 */
export const decodeIdToken = (env: Env, idToken: string): GoogleIdClaims | null => {
  try {
    const payload = idToken.split('.')[1]!
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='))
    const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (ch) => ch.charCodeAt(0)))) as GoogleIdClaims
    if (c.aud !== env.GOOGLE_CLIENT_ID) return null
    if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') return null
    if (!c.sub || c.exp * 1000 < Date.now()) return null
    return c
  } catch {
    return null
  }
}

/** Revoke a Google grant (disconnect / account deletion). Best effort. */
export const revokeGoogleToken = async (token: string) => {
  const res = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  }).catch(() => null)
  return Boolean(res?.ok)
}

export const revokeMailConnection = async (env: Env, conn: MailConnectionRow) => {
  try {
    await revokeGoogleToken(await decrypt(env, conn.refresh_token_enc))
  } catch (e) {
    console.error('gmail revoke failed', conn.user_id, e)
  }
}

const accessTokenCache = new Map<string, { token: string; exp: number }>()

export const accessTokenFor = async (env: Env, conn: MailConnectionRow) => {
  const cached = accessTokenCache.get(conn.user_id)
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const refreshToken = await decrypt(env, conn.refresh_token_enc)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  if (!res.ok) {
    const text = await res.text()
    if (text.includes('invalid_grant')) await updateMailConnection(env, conn.user_id, 'gmail', { status: 'revoked', last_error: 'Access revoked — reconnect Gmail' })
    console.error('gmail refresh failed', conn.user_id, res.status, text.slice(0, 200))
    throw new Error('Gmail access token refresh failed')
  }
  const json = (await res.json()) as { access_token: string; expires_in: number }
  accessTokenCache.set(conn.user_id, { token: json.access_token, exp: Date.now() + json.expires_in * 1000 })
  return json.access_token
}

const gget = async <T>(token: string, path: string): Promise<T> => {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) {
    const err = new Error(`gmail ${path} → ${res.status} ${await res.text()}`) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  return (await res.json()) as T
}

export const getProfile = (token: string) => gget<{ emailAddress: string; historyId: string }>(token, '/profile')

export const startWatch = async (env: Env, token: string) => {
  const res = await fetch(`${API}/watch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ topicName: env.GMAIL_PUBSUB_TOPIC, labelIds: ['INBOX'], labelFilterBehavior: 'include' }),
  })
  if (!res.ok) throw new Error(`watch failed: ${res.status} ${await res.text()}`)
  return (await res.json()) as { historyId: string; expiration: string }
}

type GmailPart = { mimeType: string; body?: { data?: string; size?: number }; parts?: GmailPart[]; headers?: { name: string; value: string }[] }
type GmailMessage = { id: string; threadId: string; internalDate: string; payload: GmailPart; snippet?: string }

const b64urlDecode = (data: string) => {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

const collectBodies = (part: GmailPart, out: { text: string; html: string }) => {
  if (part.mimeType === 'text/plain' && part.body?.data) out.text += b64urlDecode(part.body.data)
  else if (part.mimeType === 'text/html' && part.body?.data) out.html += b64urlDecode(part.body.data)
  for (const p of part.parts ?? []) collectBodies(p, out)
  return out
}

const header = (m: GmailMessage, name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''

/** Fetch one message; returns null when it's clearly not a bank alert (cheap metadata check first). */
export const fetchCandidate = async (token: string, id: string) => {
  const meta = await gget<GmailMessage>(token, `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)
  const from = header(meta, 'From')
  const subject = header(meta, 'Subject')
  if (!isBankSender(from) && !looksLikeTransaction(subject, meta.snippet ?? '')) return null
  const full = await gget<GmailMessage>(token, `/messages/${id}?format=full`)
  const bodies = collectBodies(full.payload, { text: '', html: '' })
  return {
    messageId: header(full, 'Message-ID') || `gmail:${id}`,
    from,
    subject,
    text: bodies.text || htmlToText(bodies.html),
    html: bodies.html,
    date: Number(full.internalDate),
  }
}

const processMessages = async (env: Env, userId: string, token: string, ids: string[], notify: boolean) => {
  const results: IngestResult[] = []
  for (const id of ids) {
    try {
      const candidate = await fetchCandidate(token, id)
      if (!candidate) continue
      results.push(await ingestEmail(env, userId, { ...candidate, source: 'gmail' }, { notify }))
    } catch (e) {
      console.error('gmail message failed', id, e)
    }
  }
  return results
}

/** Initial import of recent bank alerts after connecting (silent — no notifications). */
export const backfill = async (env: Env, userId: string, days = 30, max = 40) => {
  const conn = await getMailConnection(env, userId)
  if (!conn) return []
  const token = await accessTokenFor(env, conn)
  const q = encodeURIComponent(`${gmailBankQuery()} newer_than:${days}d`)
  const list = await gget<{ messages?: { id: string }[] }>(token, `/messages?q=${q}&maxResults=${max}`)
  return processMessages(env, userId, token, (list.messages ?? []).map((m) => m.id), false)
}

/** Incremental sync from the stored historyId (used by Pub/Sub push, cron and manual refresh). */
export const syncHistory = async (env: Env, userId: string, opts: { notify: boolean }) => {
  const conn = await getMailConnection(env, userId)
  if (!conn || conn.status !== 'active') return []
  const token = await accessTokenFor(env, conn)
  if (!conn.history_id) {
    const profile = await getProfile(token)
    await updateMailConnection(env, userId, 'gmail', { history_id: profile.historyId, last_sync_at: Date.now() })
    return []
  }
  const ids: string[] = []
  let pageToken = ''
  let latest = conn.history_id
  try {
    do {
      const page = await gget<{ history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; historyId: string; nextPageToken?: string }>(
        token,
        `/history?startHistoryId=${conn.history_id}&historyTypes=messageAdded${pageToken ? `&pageToken=${pageToken}` : ''}`,
      )
      for (const h of page.history ?? []) for (const m of h.messagesAdded ?? []) if (!m.message.labelIds?.includes('SENT')) ids.push(m.message.id)
      latest = page.historyId
      pageToken = page.nextPageToken ?? ''
    } while (pageToken && ids.length < 200)
  } catch (e) {
    // historyId too old (404) → re-anchor and backfill a short window
    if ((e as { status?: number }).status === 404) {
      const profile = await getProfile(token)
      await updateMailConnection(env, userId, 'gmail', { history_id: profile.historyId })
      return backfill(env, userId, 3, 20)
    }
    await updateMailConnection(env, userId, 'gmail', { last_error: String(e).slice(0, 300) })
    throw e
  }
  const results = await processMessages(env, userId, token, [...new Set(ids)], opts.notify)
  await updateMailConnection(env, userId, 'gmail', { history_id: latest, last_sync_at: Date.now(), last_error: null })
  return results
}
