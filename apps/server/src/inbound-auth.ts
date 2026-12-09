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
