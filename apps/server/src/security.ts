import type { Env } from './env.ts'

const enc = new TextEncoder()

// ---- encoding -------------------------------------------------------------------------------

export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

// ---- randomness -----------------------------------------------------------------------------

/** URL-safe random token with `bytes * 8` bits of entropy (session tokens, OAuth state, codes). */
export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)))

/** Unbiased random string over `alphabet` (rejection sampling). */
export const randomString = (length: number, alphabet: string) => {
  const n = alphabet.length
  const limit = 256 - (256 % n)
  let out = ''
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(Math.min(4096, (length - out.length) * 2)))) {
      if (b < limit) out += alphabet[b % n]
      if (out.length === length) break
    }
  }
  return out
}

/** Crockford base32 without look-alikes; used for codes people type (invites). 10 chars ≈ 50 bits. */
export const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
export const newInviteCode = () => randomString(10, INVITE_ALPHABET)

/** Mail forwarding token: 20 lower-case base32 chars ≈ 100 bits. */
export const newInboundToken = () => randomString(20, 'abcdefghijkmnpqrstuvwxyz23456789')

/** Six-digit numeric one-time code, uniformly distributed. */
export const newOtp = () => randomString(6, '0123456789')

// ---- hashing / MAC --------------------------------------------------------------------------

export const sha256Hex = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))))
export const sha256B64url = async (s: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))))

const hmacKey = (secret: string) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])

/** HMAC-SHA256 keyed with the server secret (OTP storage: a DB leak alone can't brute-force codes offline). */
export const hmacHex = async (env: Env, message: string) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env.AUTH_SECRET), enc.encode(message))))

/** Constant-time string comparison. */
export const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** RFC 7636 S256: challenge = BASE64URL(SHA256(verifier)). */
export const verifyPkce = async (verifier: string, challenge: string) => {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false
  return safeEqual(await sha256B64url(verifier), challenge)
}

// ---- AES-GCM for secrets at rest (Gmail refresh tokens) --------------------------------------

const encKey = (env: Env) => crypto.subtle.importKey('raw', unb64(env.TOKEN_ENC_KEY), 'AES-GCM', false, ['encrypt', 'decrypt'])

export const encrypt = async (env: Env, plaintext: string) => {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encKey(env), enc.encode(plaintext)))
  return `${b64(iv)}.${b64(ct)}`
}

export const decrypt = async (env: Env, value: string) => {
  const [iv, ct] = value.split('.') as [string, string]
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await encKey(env), unb64(ct))
  return new TextDecoder().decode(pt)
}

/**
 * Sync payload for server-side LiveStore clients (the MCP store-client Durable Object). Those
 * reach the sync backend over Durable Object RPC, which carries no headers, so the acting user
 * travels in the payload, signed and bound to one store. Only code holding AUTH_SECRET can mint it.
 */
const INTERNAL_PREFIX = 'int1.'
export const internalSyncToken = async (env: Env, userId: string, storeId: string) => `${INTERNAL_PREFIX}${userId}.${await hmacHex(env, `livestore-internal|${userId}|${storeId}`)}`

export const verifyInternalSyncToken = async (env: Env, token: unknown, storeId: string): Promise<string | null> => {
  if (typeof token !== 'string' || !token.startsWith(INTERNAL_PREFIX)) return null
  const [userId, mac] = token.slice(INTERNAL_PREFIX.length).split('.')
  if (!userId || !mac) return null
  return safeEqual(mac, await hmacHex(env, `livestore-internal|${userId}|${storeId}`)) ? userId : null
}
