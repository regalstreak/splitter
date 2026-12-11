import type { SplitHints } from '@splitter/core'
import { create } from 'zustand'

import { API_URL } from './config.ts'
import { useSession } from './session.ts'

/** Tracks whether the server was reachable on the last request (drives the offline pill). */
export const useOnline = create<{ online: boolean; lastOk: number }>(() => ({ online: true, lastOk: 0 }))

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

/** Called when the server says our session is no longer valid (revoked, expired, account deleted). */
let onUnauthorized: (() => void) | null = null
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn
}

export const request = async <T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> => {
  const token = useSession.getState().session?.token
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(init.headers as Record<string, string>) }
  if (init.auth !== false && token) headers.authorization = `Bearer ${token}`
  let res: Response
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    // the MCP consent cookie lives on the API host; send it for those two calls only
    const credentials: RequestCredentials = path.startsWith('/oauth/consent') ? 'include' : 'same-origin'
    res = await fetch(`${API_URL}${path}`, { ...init, headers, credentials, signal: controller.signal })
    clearTimeout(timer)
  } catch {
    useOnline.setState({ online: false })
    throw new ApiError("Can't reach Splitter — you're offline. Changes are saved and will sync later.", 0)
  }
  useOnline.setState({ online: true, lastOk: Date.now() })
  const text = await res.text()
  let json: unknown = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  if (res.status === 401 && init.auth !== false && token) onUnauthorized?.()
  if (!res.ok) throw new ApiError((json as { error?: string }).error ?? `Request failed (${res.status})`, res.status)
  return json as T
}

export type InboxTxn = {
  id: string
  source: string
  amount: number
  currency: string
  direction: 'debit' | 'credit'
  merchant: string
  merchantKey: string
  vpa: string | null
  isP2P: boolean
  category: string
  accountLabel: string
  channel: string
  occurredAt: number
  note: string | null
}

export type PublicUser = { id: string; name: string; email: string | null; upiVpa: string | null; forwardingAddress: string; notifyMinAmount: number }

export type MailStatus = {
  email: string | null
  googleConfigured: boolean
  gmailConnect: boolean
  gmail: { email: string; status: string; lastSyncAt: number | null; lastError: string | null; push: boolean } | null
  forwarding: { address: string; confirmation: { code: string; link: string | null; received_at: number } | null; resetAt: number | null; seenAt: number | null }
}

export type AuthMethods = { email: boolean; google: boolean; apple: boolean; devSignup: boolean }
export type Device = { name: string; platform: string }
export type SignInResult = { token: string; user: PublicUser; isNew: boolean }
export type SessionRow = { id: string; deviceName: string | null; platform: string | null; createdAt: number; lastUsedAt: number; current: boolean }

const post = <T>(path: string, body: unknown, auth = true) => request<T>(path, { method: 'POST', body: JSON.stringify(body), auth })

export const api = {
  health: () => request<{ ok: boolean; dev: boolean; googleConfigured: boolean; auth?: AuthMethods }>('/', { auth: false }),

  // sign-in
  emailStart: (email: string) => post<{ ok: true; devCode?: string }>('/auth/email/start', { email }, false),
  emailVerify: (email: string, code: string, device: Device) => post<SignInResult>('/auth/email/verify', { email, code, device }, false),
  apple: (identityToken: string, nonce: string, name: string | null, device: Device) => post<SignInResult>('/auth/apple', { identityToken, nonce, name, device }, false),
  exchange: (code: string, codeVerifier: string, device: Device) => post<SignInResult>('/auth/exchange', { code, codeVerifier, device }, false),
  /** Local development servers only. */
  devSignup: (body: { name: string }) => post<SignInResult>('/auth/signup', body, false),

  // AI assistants (MCP): consent screen + connected apps
  consentInfo: (handle: string) =>
    request<{ clientName: string; clientDomain?: string; clientUri?: string; redirectHost: string; redirectIsLoopback: boolean; scope: string[] }>(`/oauth/consent?handle=${encodeURIComponent(handle)}`),
  consent: (handle: string, approve: boolean, allowChanges: boolean) => post<{ redirectTo: string }>('/oauth/consent', { handle, approve, allowChanges }),
  connections: () => request<{ mcpUrl: string; connections: { id: string; name: string; domain: string | null; canChange: boolean; connectedAt: number | null }[] }>('/connections'),
  revokeConnection: (id: string) => request(`/connections/${id}`, { method: 'DELETE' }),

  // sessions + account
  sessions: () => request<{ sessions: SessionRow[] }>('/auth/sessions'),
  revokeSession: (id: string) => request(`/auth/sessions/${id}`, { method: 'DELETE' }),
  logout: () => post('/auth/logout', {}),
  logoutAll: () => post('/auth/logout-all', {}),
  deleteAccount: () => request('/me', { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) }),

  me: () => request<{ user: PublicUser; identities: { provider: string; email: string | null }[]; googleConfigured: boolean; dev: boolean }>('/me'),
  updateMe: (body: { name?: string; upiVpa?: string | null; notifyMinAmount?: number }) => request('/me', { method: 'PATCH', body: JSON.stringify(body) }),
  /** Profile setup right after sign-in, before the session is stored. */
  updateMeAs: (token: string, body: { name?: string; upiVpa?: string | null }) =>
    request('/me', { method: 'PATCH', body: JSON.stringify(body), auth: false, headers: { authorization: `Bearer ${token}` } }),
  pushToken: (token: string, platform: string) => request('/me/push-token', { method: 'PUT', body: JSON.stringify({ token, platform }) }),
  hints: (hints: SplitHints) => request('/me/hints', { method: 'PUT', body: JSON.stringify(hints) }),
  invite: (groupId: string, name?: string) =>
    request<{ code: string; url: string; appUrl: string }>(`/groups/${groupId}/invite${name ? `?name=${encodeURIComponent(name)}` : ''}`),
  join: (code: string) => request<{ groupId: string; name: string | null }>('/groups/join', { method: 'POST', body: JSON.stringify({ code }) }),
  leave: (groupId: string) => request(`/groups/${groupId}/membership`, { method: 'DELETE' }),
  groups: () => request<{ groups: { id: string; name: string | null }[]; removed: string[] }>('/groups'),
  inbox: () => request<{ items: InboxTxn[] }>('/inbox'),
  inboxItem: (id: string) => request<{ txn: InboxTxn }>(`/inbox/${encodeURIComponent(id)}`),
  rotateInvite: (groupId: string) => post<{ code: string; url: string; appUrl: string }>(`/groups/${groupId}/invite/rotate`, {}),
  gmailLink: (codeChallenge: string, client: 'app' | 'web' = 'app') => post<{ url: string }>('/mail/gmail/link', { codeChallenge, client }),
  gmailComplete: (code: string, codeVerifier: string) => post<{ ok: true; email: string }>('/mail/gmail/complete', { code, codeVerifier }),
  ack: (ids: string[]) => request('/inbox/ack', { method: 'POST', body: JSON.stringify({ ids }) }),
  mail: () => request<MailStatus>('/mail'),
  /** Public: the group behind an invite code (shown while a new invitee signs up). */
  invitePeek: (code: string) => request<{ name: string }>(`/invites/${encodeURIComponent(code)}`, { auth: false }),
  /** Start forwarding setup over with a new address (the old one stops working). */
  forwardingReset: () => post<{ address: string; resetAt: number }>('/mail/forwarding/reset', {}),
  mailSync: () => request<{ imported: number }>('/mail/sync', { method: 'POST' }),
  disconnectGmail: () => request('/mail/gmail', { method: 'DELETE' }),
  devIngest: (body: { from: string; subject: string; text: string; notify?: boolean }) =>
    request<{ status: string; txn?: InboxTxn; notified?: number }>('/dev/ingest', { method: 'POST', body: JSON.stringify(body) }),
}
