import { generateKeyPairSync } from 'node:crypto'

import { authenticate, sealMessage } from 'mailauth'
// @ts-expect-error no types for the deep import
import { dkimSign } from 'mailauth/lib/dkim/sign.js'
import { beforeAll, describe, expect, it } from 'vitest'

// @ts-expect-error plain .mjs, no types
import { sign, summarize } from '../../../infra/mx/pipe.mjs'
import { isAuthenticViaMx, MX_MAX_SKEW_MS, verifyMxRequest, type MxAuthSummary } from '../src/inbound-auth.ts'
import { inboundToken } from '../src/inbound-mail.ts'

// ---- a tiny fake DNS + key material so real mailauth runs offline --------------------------------

type Key = { priv: string; pub: string }
const mkKey = (): Key => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return { priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
}
const txt = new Map<string, string>()
const resolver = async (name: string, rr: string) => {
  const v = rr === 'TXT' ? txt.get(name) : undefined
  if (v) return [[v]]
  throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' })
}

let bank: Key, google: Key, attacker: Key
beforeAll(() => {
  bank = mkKey()
  google = mkKey()
  attacker = mkKey()
  txt.set('s1._domainkey.hdfcbank.bank.in', `v=DKIM1; k=rsa; p=${bank.pub}`)
  txt.set('_dmarc.hdfcbank.bank.in', 'v=DMARC1; p=reject')
  txt.set('arc-20240605._domainkey.google.com', `v=DKIM1; k=rsa; p=${google.pub}`)
  txt.set('arc._domainkey.evil.example', `v=DKIM1; k=rsa; p=${attacker.pub}`)
})

const FROM = 'alerts@hdfcbank.bank.in'
const alert = (from = FROM, body = 'Rs.500.00 has been debited from account **1234 to VPA zomato@icici on 11-12-26.') =>
  Buffer.from(
    `From: HDFC Bank InstaAlerts <${from}>\r\nTo: me@gmail.com\r\nSubject: You have done a UPI txn. Check details!\r\n` +
      `Message-ID: <${Math.random()}@hdfcbank.bank.in>\r\nDate: Thu, 11 Dec 2026 10:00:00 +0530\r\n\r\n${body}\r\n`,
  )

const dkim = async (msg: Buffer, key: Key, d: string, s: string) => {
  const r = await dkimSign(msg, { signatureData: [{ signingDomain: d, selector: s, privateKey: key.priv }] })
  return Buffer.concat([Buffer.from(r.signatures), msg])
}

/** What the forwarder (e.g. Gmail) does: authenticate what it received, then ARC-seal it. */
const forward = async (msg: Buffer, sealer: { key: Key; d: string; s: string; mta: string }, claim?: string) => {
  const at = await authenticate(msg, { ip: '175.100.1.1', helo: 'mail.hdfcbank.bank.in', sender: FROM, mta: sealer.mta, resolver, disableBimi: true })
  const authResults = claim ?? `${sealer.mta}; ${[...at.dkim.results.map((r: { info: string }) => r.info), at.dmarc ? at.dmarc.info : ''].filter(Boolean).join('; ')}`
  const seal = await sealMessage(msg, { signingDomain: sealer.d, selector: sealer.s, privateKey: sealer.key.priv, authResults, cv: 'none' })
  return Buffer.concat([seal, msg])
}

/** What our MX computes, after the bank's DKIM has broken in transit (we simulate with a key rotation). */
const atMx = async (msg: Buffer, { breakBankDkim = true } = {}) => {
  const saved = txt.get('s1._domainkey.hdfcbank.bank.in')!
  if (breakBankDkim) txt.set('s1._domainkey.hdfcbank.bank.in', `v=DKIM1; k=rsa; p=${mkKey().pub}`)
  try {
    const r = await authenticate(msg, { ip: '209.85.218.41', helo: 'mail-ej1-f41.google.com', sender: 'me+caf_=t_x@gmail.com', mta: 'mx.gosplitter.com', resolver, disableBimi: true })
    return summarize(r) as MxAuthSummary
  } finally {
    txt.set('s1._domainkey.hdfcbank.bank.in', saved)
  }
}

const GMAIL = () => ({ key: google, d: 'google.com', s: 'arc-20240605', mta: 'mx.google.com' })

describe('own MX: who is the sender really', () => {
  it('accepts a Gmail-forwarded bank alert whose DKIM broke (the HDFC case)', async () => {
    const fwd = await forward(await dkim(alert(), bank, 'hdfcbank.bank.in', 's1'), GMAIL())
    const s = await atMx(fwd)
    expect(s.dmarc?.result).toBe('fail') // what Cloudflare rejects on
    expect(s.arc).toMatchObject({ result: 'pass', sealer: 'google.com', aar: { dmarc: 'pass', dmarcFrom: 'hdfcbank.bank.in' } })
    expect(isAuthenticViaMx(s, FROM)).toBe(true)
  })

  it('accepts a direct or intact message on its own DMARC pass', async () => {
    const s = await atMx(await dkim(alert(), bank, 'hdfcbank.bank.in', 's1'), { breakBankDkim: false })
    expect(s.dmarc?.result).toBe('pass')
    expect(isAuthenticViaMx(s, FROM)).toBe(true)
  })

  it('rejects a plain spoof with no signature', async () => {
    const s = await atMx(alert())
    expect(isAuthenticViaMx(s, FROM)).toBe(false)
  })

  it('rejects an ARC seal from an untrusted domain even if it claims dmarc=pass', async () => {
    const evil = { key: attacker, d: 'evil.example', s: 'arc', mta: 'mx.evil.example' }
    const fwd = await forward(alert(), evil, 'mx.evil.example; dkim=pass header.d=hdfcbank.bank.in; dmarc=pass header.from=hdfcbank.bank.in')
    const s = await atMx(fwd)
    expect(s.arc.result).toBe('pass')
    expect(s.arc.sealer).toBe('evil.example')
    expect(isAuthenticViaMx(s, FROM)).toBe(false)
  })

  it('rejects when Gmail itself recorded a DMARC failure (spoof forwarded through Gmail)', async () => {
    const fwd = await forward(alert(), GMAIL())
    const s = await atMx(fwd)
    expect(s.arc.sealer).toBe('google.com')
    expect(s.arc.aar?.dmarc).not.toBe('pass')
    expect(isAuthenticViaMx(s, FROM)).toBe(false)
  })

  it('rejects a genuine forwarded alert that was edited after sealing', async () => {
    const fwd = await forward(await dkim(alert(), bank, 'hdfcbank.bank.in', 's1'), GMAIL())
    const tampered = Buffer.from(fwd.toString().replace('Rs.500.00', 'Rs.9500.00'))
    const s = await atMx(tampered)
    expect(s.arc.result).toBe('fail')
    expect(isAuthenticViaMx(s, FROM)).toBe(false)
  })

  it('needs the recorded DMARC domain to match the From we parse', () => {
    const s: MxAuthSummary = { v: 1, dmarc: { result: 'fail', from: 'hdfcbank.bank.in' }, dkim: [], arc: { result: 'pass', i: 1, sealer: 'google.com', aar: { mta: 'mx.google.com', dmarc: 'pass', dmarcFrom: 'hdfcbank.bank.in' } } }
    expect(isAuthenticViaMx(s, 'alerts@hdfcbank.bank.in')).toBe(true)
    expect(isAuthenticViaMx(s, 'alerts@icicibank.com')).toBe(false)
    expect(isAuthenticViaMx({ ...s, arc: { ...s.arc, result: 'fail' } }, 'alerts@hdfcbank.bank.in')).toBe(false)
    expect(isAuthenticViaMx(null, 'alerts@hdfcbank.bank.in')).toBe(false)
  })
})

describe('MX → Worker request signing', () => {
  const secret = 'k'.repeat(64)
  const body = new TextEncoder().encode('From: a@b.c\r\n\r\nhi').buffer as ArrayBuffer
  const summary = { v: 1, dmarc: null, dkim: [], arc: { result: 'none', i: 0, sealer: null, aar: null } }
  const req = (over: Record<string, string> = {}, b: ArrayBuffer = body, ts = String(Date.now())) => {
    const rcpt = 't_abcdefghij0123456789@inbox.gosplitter.com'
    const auth = Buffer.from(JSON.stringify(summary)).toString('base64url')
    const h: Record<string, string> = { 'x-mx-timestamp': ts, 'x-mx-rcpt': rcpt, 'x-mx-auth': auth, 'x-mx-signature': sign(secret, ts, rcpt, auth, Buffer.from(body)), ...over }
    return [new Headers(h), b] as const
  }

  it('accepts a correctly signed request (pipe.mjs and the Worker agree)', async () => {
    const v = await verifyMxRequest(secret, ...req())
    expect(v?.rcpt).toBe('t_abcdefghij0123456789@inbox.gosplitter.com')
    expect(v?.summary).toEqual(summary)
  })
  it('rejects a changed body, recipient, summary or signature', async () => {
    expect(await verifyMxRequest(secret, ...req({}, new TextEncoder().encode('From: a@b.c\r\n\r\nHI').buffer as ArrayBuffer))).toBeNull()
    expect(await verifyMxRequest(secret, ...req({ 'x-mx-rcpt': 't_zzzzzzzzzz0123456789@inbox.gosplitter.com' }))).toBeNull()
    expect(await verifyMxRequest(secret, ...req({ 'x-mx-auth': Buffer.from(JSON.stringify({ ...summary, dmarc: { result: 'pass', from: 'b.c' } })).toString('base64url') }))).toBeNull()
    expect(await verifyMxRequest(secret, ...req({ 'x-mx-signature': '0'.repeat(64) }))).toBeNull()
  })
  it('rejects stale timestamps and fails closed without a secret', async () => {
    expect(await verifyMxRequest(secret, ...req({}, body, String(Date.now() - MX_MAX_SKEW_MS - 1000)))).toBeNull()
    expect(await verifyMxRequest(undefined, ...req())).toBeNull()
    expect(await verifyMxRequest('short', ...req())).toBeNull()
  })
})

describe('inbound addresses', () => {
  it('parses t_<token>@ on any of our domains', () => {
    expect(inboundToken('t_abcdefghij0123456789@inbox.gosplitter.com')).toBe('abcdefghij0123456789')
    expect(inboundToken('T-ABCDEFGHIJ0123456789@gosplitter.com')).toBe('abcdefghij0123456789')
    expect(inboundToken('abcdefghij0123456789@inbox.gosplitter.com')).toBe('abcdefghij0123456789')
    expect(inboundToken('x_abcdefghij0123456789@inbox.gosplitter.com')).toBeNull()
    expect(inboundToken('t_short@inbox.gosplitter.com')).toBeNull()
  })
})
