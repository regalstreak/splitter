import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

import type { Env } from './env.ts'

// ---- Gmail Pub/Sub push ---------------------------------------------------------------------

let googleJwks: JWTVerifyGetKey | null = null
const googleKeys = () => (googleJwks ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')))

/**
 * Pub/Sub push subscriptions with authentication attach `Authorization: Bearer <OIDC JWT>` signed by
 * Google for the configured service account and audience. Fail closed when not configured.
 */
export const verifyPubSubRequest = async (env: Env, authorization: string | undefined, keys: JWTVerifyGetKey = googleKeys()) => {
  if (!env.PUBSUB_AUDIENCE || !env.PUBSUB_SERVICE_ACCOUNT) return false
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  if (!token) return false
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: env.PUBSUB_AUDIENCE,
      algorithms: ['RS256'],
    })
    return payload.email === env.PUBSUB_SERVICE_ACCOUNT && (payload.email_verified === true || payload.email_verified === 'true')
  } catch {
    return false
  }
}

// ---- Inbound email (Cloudflare Email Routing) -----------------------------------------------

export type AuthResults = { dmarc: string | null; dmarcFrom: string | null; dkimDomains: string[] }

/**
 * Parse the Authentication-Results header that Cloudflare prepends. Only the FIRST such header is
 * trusted, and only if its authserv-id is mx.cloudflare.net — senders can add their own fake ones
 * further down.
 */
export const trustedAuthResults = (headers: readonly { key: string; value: string }[]): AuthResults | null => {
  const first = headers.find((h) => h.key.toLowerCase() === 'authentication-results')
  if (!first) return null
  const value = first.value.replace(/\s+/g, ' ').trim()
  const [servId, ...parts] = value.split(';').map((p) => p.trim())
  if (servId?.toLowerCase() !== 'mx.cloudflare.net') return null
  let dmarc: string | null = null
  let dmarcFrom: string | null = null
  const dkimDomains: string[] = []
  for (const part of parts) {
    const m = /^(\w+)=(\w+)/.exec(part)
    if (!m) continue
    const [, method, result] = m
    if (method!.toLowerCase() === 'dmarc') {
      dmarc = result!.toLowerCase()
      dmarcFrom = /header\.from=([^\s;]+)/i.exec(part)?.[1]?.toLowerCase() ?? null
    }
    if (method!.toLowerCase() === 'dkim' && result!.toLowerCase() === 'pass') {
      const d = /header\.d=([^\s;]+)/i.exec(part)?.[1]?.toLowerCase()
      if (d) dkimDomains.push(d)
    }
  }
  return { dmarc, dmarcFrom, dkimDomains }
}

const domainOf = (address: string) => address.split('@').pop()!.toLowerCase().replace(/>$/, '')
const aligned = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)

/**
 * Is this message really from the domain in its From header? Requires DMARC pass (which needs an
 * aligned SPF or DKIM pass) as evaluated by Cloudflare, or an aligned DKIM pass when the sender
 * publishes no DMARC record.
 */
export const isAuthenticFrom = (results: AuthResults | null, fromAddress: string) => {
  if (!results || !fromAddress.includes('@')) return false
  const from = domainOf(fromAddress)
  if (results.dmarc === 'pass') return !results.dmarcFrom || aligned(results.dmarcFrom, from)
  return results.dkimDomains.some((d) => aligned(d, from))
}

// ---- Inbound email (own MX: mx.gosplitter.com → POST /inbound/mail) -------------------------
//
// Cloudflare Email Routing rejects forwarded bank alerts whose DKIM broke in transit (HDFC etc.
// publish p=reject). Our own MX accepts them, authenticates with mailauth and reports a summary,
// HMAC-signed. Here we decide whether the From domain is genuine.

export type MxAuthSummary = {
  v: 1
  /** Our own DMARC evaluation of the message as it reached the MX. */
  dmarc: { result: string | null; from: string | null } | null
  dkim: { d: string | null; result: string | null }[]
  arc: {
    result: string
    i: number
    /** d= of the newest ARC-Message-Signature, i.e. who sealed the last hop. */
    sealer: string | null
    /** What that sealer recorded when IT received the message (ARC-Authentication-Results). */
    aar: { mta: string | null; dmarc: string | null; dmarcFrom: string | null } | null
  }
}

/**
 * Forwarders whose ARC seal we take as evidence of what they saw. Gmail seals with d=google.com,
 * Outlook/Microsoft 365 with d=microsoft.com. Anyone can add ARC headers; only these domains'
 * keys make the seal mean something.
 */
export const TRUSTED_ARC_SEALERS = ['google.com', 'microsoft.com']

export const isAuthenticViaMx = (s: MxAuthSummary | null, fromAddress: string) => {
  if (!s || s.v !== 1 || !fromAddress.includes('@')) return false
  const from = domainOf(fromAddress)
  // 1. Signature survived forwarding: our own DMARC passes for the From domain.
  if (s.dmarc?.result === 'pass' && s.dmarc.from && aligned(s.dmarc.from, from)) return true
  // 2. No DMARC record at all, but an aligned DKIM signature verifies.
  if ((s.dmarc?.result === 'none' || !s.dmarc) && s.dkim.some((d) => d.result === 'pass' && d.d && aligned(d.d, from))) return true
  // 3. Broke in forwarding: a valid ARC chain, sealed by a trusted forwarder, recording that DMARC
  //    passed for this same From domain when the forwarder received it from the bank.
  const { arc } = s
  return (
    arc.result === 'pass' &&
    !!arc.sealer &&
    TRUSTED_ARC_SEALERS.includes(arc.sealer.toLowerCase()) &&
    arc.aar?.dmarc === 'pass' &&
    !!arc.aar.dmarcFrom &&
    aligned(arc.aar.dmarcFrom.toLowerCase(), from)
  )
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (s: string) => (/^[0-9a-f]{64}$/.test(s) ? new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16))) : null)

export const MX_MAX_SKEW_MS = 5 * 60_000

/**
 * Check the MX's HMAC over `${ts}\n${rcpt}\n${authB64}\n${sha256hex(body)}` and the timestamp.
 * Returns the recipient and decoded summary, or null. Fails closed without a configured secret.
 */
export const verifyMxRequest = async (
  secret: string | undefined,
  headers: { get(name: string): string | null },
  body: ArrayBuffer,
  now = Date.now(),
): Promise<{ rcpt: string; summary: MxAuthSummary } | null> => {
  if (!secret || secret.length < 32) return null
  const ts = headers.get('x-mx-timestamp') ?? ''
  const rcpt = headers.get('x-mx-rcpt') ?? ''
  const authB64 = headers.get('x-mx-auth') ?? ''
  const sig = fromHex((headers.get('x-mx-signature') ?? '').toLowerCase())
  if (!/^\d{13}$/.test(ts) || Math.abs(now - Number(ts)) > MX_MAX_SKEW_MS || !rcpt || !authB64 || !sig) return null
  const bodyHash = hex(await crypto.subtle.digest('SHA-256', body))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const ok = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(`${ts}\n${rcpt}\n${authB64}\n${bodyHash}`))
  if (!ok) return null
  try {
    const json = new TextDecoder().decode(Uint8Array.from(atob(authB64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))
    return { rcpt, summary: JSON.parse(json) as MxAuthSummary }
  } catch {
    return null
  }
}
