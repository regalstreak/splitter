import { jwtVerify, SignJWT } from 'jose'

import type { Env } from './env.ts'

const secretKey = (env: Env) => new TextEncoder().encode(env.JWT_SECRET)

export const signToken = (env: Env, userId: string) =>
  new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('365d')
    .sign(secretKey(env))

export const verifyToken = async (env: Env, token: string): Promise<string> => {
  const { payload } = await jwtVerify(token, secretKey(env), { algorithms: ['HS256'] })
  if (!payload.sub) throw new Error('Token missing subject')
  return payload.sub
}

// ---- AES-GCM for refresh tokens at rest ------------------------------------------------------

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

const encKey = (env: Env) => crypto.subtle.importKey('raw', unb64(env.TOKEN_ENC_KEY), 'AES-GCM', false, ['encrypt', 'decrypt'])

export const encrypt = async (env: Env, plaintext: string) => {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encKey(env), new TextEncoder().encode(plaintext)))
  return `${b64(iv)}.${b64(ct)}`
}

export const decrypt = async (env: Env, value: string) => {
  const [iv, ct] = value.split('.') as [string, string]
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await encKey(env), unb64(ct))
  return new TextDecoder().decode(pt)
}

export const sha256Hex = async (s: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const randomToken = (bytes = 16) => {
  const arr = crypto.getRandomValues(new Uint8Array(bytes))
  return [...arr].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, bytes * 2)
}
