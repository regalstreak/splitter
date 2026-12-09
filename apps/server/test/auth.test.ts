import { isBankSender } from '@splitter/core'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'

import { AuthError, verifyAppleToken } from '../src/auth.ts'
import type { Env } from '../src/env.ts'
import { isAuthenticFrom, trustedAuthResults, verifyPubSubRequest } from '../src/inbound-auth.ts'
import { INVITE_ALPHABET, newInviteCode, newOtp, randomString, randomToken, safeEqual, sha256Hex, verifyPkce } from '../src/security.ts'

const env = {
  APPLE_AUDIENCES: 'com.regalstreak.splitter',
  PUBSUB_AUDIENCE: 'https://api.splitter.app/gmail/push',
  PUBSUB_SERVICE_ACCOUNT: 'gmail-push@splitter.iam.gserviceaccount.com',
  AUTH_SECRET: 'x'.repeat(64),
} as unknown as Env

const keyset = async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
  return { privateKey, keys: createLocalJWKSet({ keys: [jwk] }) }
}

describe('randomness', () => {
  it('tokens are long and unique', () => {
    const a = randomToken(32)
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(new Set(Array.from({ length: 200 }, () => randomToken(32))).size).toBe(200)
  })
  it('invite codes use the unambiguous alphabet and are ~50 bits', () => {
    const code = newInviteCode()
    expect(code).toHaveLength(10)
    for (const ch of code) expect(INVITE_ALPHABET).toContain(ch)
  })
  it('one-time codes are 6 digits and roughly uniform', () => {
    expect(newOtp()).toMatch(/^\d{6}$/)
    const counts = new Array(10).fill(0)
    for (const ch of randomString(50_000, '0123456789')) counts[Number(ch)]++
    for (const c of counts) expect(Math.abs(c - 5000)).toBeLessThan(400)
  })
})

describe('PKCE + compare', () => {
  it('matches the RFC 7636 test vector', async () => {
    expect(await verifyPkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true)
    expect(await verifyPkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXX', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(false)
    expect(await verifyPkce('short', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(false)
  })
  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
  })
})

describe('Sign in with Apple', () => {
  const rawNonce = 'a-very-random-raw-nonce-123456'
  const token = async (privateKey: CryptoKey, claims: Record<string, unknown>, aud = 'com.regalstreak.splitter', exp = '5m') =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer('https://appleid.apple.com').setAudience(aud).setSubject('apple-sub-1').setIssuedAt().setExpirationTime(exp).sign(privateKey)

  it('accepts a valid token with the right nonce', async () => {
    const { privateKey, keys } = await keyset()
    const t = await token(privateKey, { nonce: await sha256Hex(rawNonce), email: 'neil@icloud.com', email_verified: 'true' })
    const id = await verifyAppleToken(env, t, rawNonce, 'Neil', keys)
    expect(id).toEqual({ provider: 'apple', subject: 'apple-sub-1', email: 'neil@icloud.com', name: 'Neil' })
  })
  it('rejects a wrong nonce, wrong audience, wrong key or expired token', async () => {
    const { privateKey, keys } = await keyset()
    const other = await keyset()
    const nonce = await sha256Hex(rawNonce)
    await expect(verifyAppleToken(env, await token(privateKey, { nonce: await sha256Hex('different-nonce-abcdefgh') }), rawNonce, null, keys)).rejects.toBeInstanceOf(AuthError)
    await expect(verifyAppleToken(env, await token(privateKey, { nonce }, 'com.evil.app'), rawNonce, null, keys)).rejects.toBeInstanceOf(AuthError)
    await expect(verifyAppleToken(env, await token(other.privateKey, { nonce }), rawNonce, null, keys)).rejects.toBeInstanceOf(AuthError)
    await expect(verifyAppleToken(env, await token(privateKey, { nonce }, undefined, '-1m'), rawNonce, null, keys)).rejects.toBeInstanceOf(AuthError)
  })
  it('ignores an unverified email', async () => {
    const { privateKey, keys } = await keyset()
    const t = await token(privateKey, { nonce: await sha256Hex(rawNonce), email: 'x@y.com', email_verified: false })
    expect((await verifyAppleToken(env, t, rawNonce, null, keys)).email).toBeNull()
  })
})

describe('Pub/Sub push authentication', () => {
  const sign = (privateKey: CryptoKey, claims: Record<string, unknown>, aud = env.PUBSUB_AUDIENCE) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer('https://accounts.google.com').setAudience(aud).setIssuedAt().setExpirationTime('5m').sign(privateKey)

  it('accepts Google-signed tokens for our service account only', async () => {
    const { privateKey, keys } = await keyset()
    const good = await sign(privateKey, { email: env.PUBSUB_SERVICE_ACCOUNT, email_verified: true })
    expect(await verifyPubSubRequest(env, `Bearer ${good}`, keys)).toBe(true)
    expect(await verifyPubSubRequest(env, `Bearer ${await sign(privateKey, { email: 'attacker@x.iam.gserviceaccount.com', email_verified: true })}`, keys)).toBe(false)
    expect(await verifyPubSubRequest(env, `Bearer ${await sign(privateKey, { email: env.PUBSUB_SERVICE_ACCOUNT, email_verified: true }, 'https://other')}`, keys)).toBe(false)
    expect(await verifyPubSubRequest(env, undefined, keys)).toBe(false)
  })
  it('fails closed when not configured', async () => {
    const { privateKey, keys } = await keyset()
    const t = await sign(privateKey, { email: env.PUBSUB_SERVICE_ACCOUNT, email_verified: true })
    expect(await verifyPubSubRequest({ ...env, PUBSUB_AUDIENCE: '' }, `Bearer ${t}`, keys)).toBe(false)
  })
})

describe('inbound email authentication', () => {
  const h = (...values: string[]) => values.map((value) => ({ key: 'Authentication-Results', value }))

  it('trusts only the first header, and only from mx.cloudflare.net', () => {
    expect(trustedAuthResults(h('mx.cloudflare.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net; spf=fail'))).toEqual({
      dmarc: 'pass',
      dmarcFrom: 'hdfcbank.net',
      dkimDomains: ['hdfcbank.net'],
    })
    // a sender-supplied header below Cloudflare's is ignored
    expect(trustedAuthResults(h('mx.cloudflare.net; dkim=fail; dmarc=fail header.from=hdfcbank.net', 'mx.cloudflare.net; dmarc=pass header.from=hdfcbank.net'))?.dmarc).toBe('fail')
    // a forged header that isn't Cloudflare's is not trusted
    expect(trustedAuthResults(h('evil.example; dmarc=pass header.from=hdfcbank.net'))).toBeNull()
  })

  it('requires DMARC (or aligned DKIM) for the From domain', () => {
    const pass = trustedAuthResults(h('mx.cloudflare.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net'))
    expect(isAuthenticFrom(pass, 'alerts@hdfcbank.net')).toBe(true)
    expect(isAuthenticFrom(pass, 'alerts@evil.com')).toBe(false)
    const fail = trustedAuthResults(h('mx.cloudflare.net; dkim=none; spf=fail; dmarc=fail header.from=hdfcbank.net'))
    expect(isAuthenticFrom(fail, 'alerts@hdfcbank.net')).toBe(false)
    const dkimOnly = trustedAuthResults(h('mx.cloudflare.net; dkim=pass header.d=mail.smallbank.in; dmarc=none'))
    expect(isAuthenticFrom(dkimOnly, 'alerts@smallbank.in')).toBe(true)
    expect(isAuthenticFrom(null, 'alerts@hdfcbank.net')).toBe(false)
  })

  it('bank sender check is by domain, not substring', () => {
    expect(isBankSender('HDFC Bank <alerts@hdfcbank.net>')).toBe(true)
    expect(isBankSender('alerts@mail.hdfcbank.net')).toBe(true)
    expect(isBankSender('alerts@hdfcbank.net.evil.com')).toBe(false)
    expect(isBankSender('hdfcbank.net@evil.com')).toBe(false)
  })
})
