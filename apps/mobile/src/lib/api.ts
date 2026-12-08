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

export const request = async <T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> => {
  const token = useSession.getState().session?.token
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(init.headers as Record<string, string>) }
  if (init.auth !== false && token) headers.authorization = `Bearer ${token}`
  let res: Response
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    res = await fetch(`${API_URL}${path}`, { ...init, headers, signal: controller.signal })
    clearTimeout(timer)
  } catch {
    useOnline.setState({ online: false })
    throw new ApiError("Can't reach Splitter — you're offline. Changes are saved and will sync later.", 0)
  }
  useOnline.setState({ online: true, lastOk: Date.now() })
  const text = await res.text()
  const json = text ? JSON.parse(text) : {}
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
  googleConfigured: boolean
  gmail: { email: string; status: string; lastSyncAt: number | null; lastError: string | null; push: boolean } | null
  forwarding: { address: string; confirmation: { code: string; link: string | null; received_at: number } | null }
}

export const api = {
  health: () => request<{ ok: boolean; dev: boolean; googleConfigured: boolean }>('/', { auth: false }),
  signup: (body: { name: string; upiVpa?: string; email?: string }) =>
    request<{ token: string; user: PublicUser }>('/auth/signup', { method: 'POST', body: JSON.stringify(body), auth: false }),
  me: () => request<{ user: PublicUser; googleConfigured: boolean; dev: boolean }>('/me'),
  updateMe: (body: { name?: string; upiVpa?: string | null; notifyMinAmount?: number }) => request('/me', { method: 'PATCH', body: JSON.stringify(body) }),
  pushToken: (token: string, platform: string) => request('/me/push-token', { method: 'PUT', body: JSON.stringify({ token, platform }) }),
  hints: (hints: SplitHints) => request('/me/hints', { method: 'PUT', body: JSON.stringify(hints) }),
  invite: (groupId: string, name?: string) =>
    request<{ code: string; url: string; appUrl: string }>(`/groups/${groupId}/invite${name ? `?name=${encodeURIComponent(name)}` : ''}`),
  join: (code: string) => request<{ groupId: string; name: string | null }>('/groups/join', { method: 'POST', body: JSON.stringify({ code }) }),
  leave: (groupId: string) => request(`/groups/${groupId}/membership`, { method: 'DELETE' }),
  inbox: () => request<{ items: InboxTxn[] }>('/inbox'),
  ack: (ids: string[]) => request('/inbox/ack', { method: 'POST', body: JSON.stringify({ ids }) }),
  mail: () => request<MailStatus>('/mail'),
  mailSync: () => request<{ imported: number }>('/mail/sync', { method: 'POST' }),
  disconnectGmail: () => request('/mail/gmail', { method: 'DELETE' }),
  devIngest: (body: { from: string; subject: string; text: string; notify?: boolean }) =>
    request<{ status: string; txn?: InboxTxn; notified?: number }>('/dev/ingest', { method: 'POST', body: JSON.stringify(body) }),
}
