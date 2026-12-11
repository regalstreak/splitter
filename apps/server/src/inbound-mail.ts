import PostalMime from 'postal-mime'

import { isBankSender } from '@splitter/core'

import { getUserByInboundToken } from './db.ts'
import type { Env } from './env.ts'
import { ingestEmail } from './ingest.ts'

export const INBOUND_MAX_BYTES = 2_000_000

/** `t_<20 [a-z0-9]>` (or `t-…`, or the bare token) local part → token, else null. */
export const inboundToken = (recipient: string) => {
  const local = recipient.split('@')[0]!.toLowerCase()
  const token = local.replace(/^t[_-]/, '')
  return /^[a-z0-9]{20}$/.test(token) ? token : null
}

export type InboundOutcome = 'unknown-recipient' | 'too-large' | 'unauthenticated' | 'forwarding-code' | 'not-bank' | 'ingested'

/**
 * Shared by both inbound paths (Cloudflare Email Routing and our own MX). `isAuthentic` gets the
 * parsed From address and says whether the transport proved it genuine.
 * Unknown recipients are dropped silently (a bounce would let senders probe tokens).
 */
export const deliverInbound = async (
  env: Env,
  recipient: string,
  raw: ArrayBuffer,
  isAuthentic: (from: string, headers: readonly { key: string; value: string }[]) => boolean,
  source: string,
): Promise<InboundOutcome> => {
  const token = inboundToken(recipient)
  if (!token) return 'unknown-recipient'
  const user = await getUserByInboundToken(env, token)
  if (!user) return 'unknown-recipient'
  if (raw.byteLength > INBOUND_MAX_BYTES) return 'too-large'
  const parsed = await PostalMime.parse(raw)
  const from = parsed.from?.address ?? ''
  const subject = parsed.subject ?? ''
  if (!isAuthentic(from, parsed.headers)) {
    console.warn('inbound email rejected: unauthenticated sender', source, user.id, from.split('@')[1])
    return 'unauthenticated'
  }
  // Gmail forwarding verification: keep the code so the app can show it.
  if (from.toLowerCase() === 'forwarding-noreply@google.com') {
    const code = /#(\d{6,12})/.exec(subject)?.[1] ?? /confirmation code:\s*(\d+)/i.exec(parsed.text ?? '')?.[1] ?? ''
    const link = /(https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s"<>]+)/.exec(parsed.text ?? parsed.html ?? '')?.[1] ?? null
    await env.DB.prepare('INSERT OR REPLACE INTO forwarding_codes (user_id, code, link, received_at) VALUES (?, ?, ?, ?)').bind(user.id, code, link, Date.now()).run()
    return 'forwarding-code'
  }
  // Only bank and card alert senders become transactions.
  if (!isBankSender(from)) return 'not-bank'
  await env.DB.prepare('UPDATE users SET forward_seen_at = ? WHERE id = ?').bind(Date.now(), user.id).run()
  await ingestEmail(
    env,
    user.id,
    {
      messageId: parsed.messageId ?? `fwd-${crypto.randomUUID()}`,
      from,
      subject,
      text: parsed.text ?? undefined,
      html: parsed.html ?? undefined,
      date: parsed.date ? Date.parse(parsed.date) : Date.now(),
      source: 'forward',
    },
    { notify: true },
  )
  return 'ingested'
}
