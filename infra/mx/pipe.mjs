#!/usr/bin/env node
/**
 * Postfix pipe(8) delivery agent for inbox.gosplitter.com.
 *
 *   argv: ip=<client_address> helo=<client_helo> sender=<sender> rcpt=<recipient>
 *         (key=value so an empty HELO or null sender can't shift positions)
 *   stdin: the message as received
 *
 * Authenticates the message (DKIM, SPF, DMARC, ARC) with real DNS, then hands the raw bytes plus a
 * compact summary of the results to the Worker over HTTPS, signed with a shared HMAC secret. The
 * Worker decides what to trust; this host only reports.
 *
 * Exit codes follow sysexits(3), which Postfix maps to queue behaviour:
 *   0  delivered (or deliberately dropped)  -> removed from queue
 *   75 EX_TEMPFAIL                           -> stays queued, retried with backoff
 * Nothing here ever returns a permanent failure: a bounce would go to a forged sender (backscatter).
 */
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { authenticate } from 'mailauth'

const EX_OK = 0
const EX_TEMPFAIL = 75
const CONFIG_PATH = process.env.SPLITTER_MX_CONFIG ?? '/etc/splitter-mx/config.json'
const MAX_BYTES = 900_000 // Worker rejects bodies over 1 MB; Postfix message_size_limit matches
const AUTH_TIMEOUT_MS = 20_000
const POST_TIMEOUT_MS = 20_000

const log = (msg, extra = {}) => process.stderr.write(`splitter-mx: ${msg} ${JSON.stringify(extra)}\n`)

const readStdin = async () => {
  const chunks = []
  let size = 0
  for await (const c of process.stdin) {
    size += c.length
    if (size > MAX_BYTES) return null
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

const withTimeout = (p, ms, what) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms).unref())])

/** The parts of mailauth's result the Worker needs, nothing more. */
export const summarize = (r) => {
  const aar = r.arc?.authenticationResults
  return {
    v: 1,
    dmarc: r.dmarc ? { result: r.dmarc.status?.result ?? null, from: r.dmarc.domain ?? null } : null,
    dkim: (r.dkim?.results ?? []).map((d) => ({ d: d.signingDomain ?? null, result: d.status?.result ?? null })),
    arc: {
      result: r.arc?.status?.result ?? 'none',
      i: r.arc?.i || 0,
      sealer: r.arc?.signature?.signingDomain ?? null,
      aar: aar
        ? {
            mta: aar.mta ?? null,
            dmarc: aar.dmarc?.result ?? null,
            dmarcFrom: aar.dmarc?.header?.from ?? null,
          }
        : null,
    },
  }
}

export const sign = (secret, ts, rcpt, authB64, body) => {
  const bodyHash = createHash('sha256').update(body).digest('hex')
  return createHmac('sha256', secret).update(`${ts}\n${rcpt}\n${authB64}\n${bodyHash}`).digest('hex')
}

const main = async () => {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]))
  const { ip, helo, sender, rcpt } = args
  if (!rcpt) {
    log('missing argv')
    return EX_TEMPFAIL
  }
  let config
  try {
    config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  } catch (e) {
    log('config unreadable', { err: String(e) })
    return EX_TEMPFAIL
  }
  const raw = await readStdin()
  if (!raw) {
    log('too large, dropped', { rcpt })
    return EX_OK
  }

  let summary
  try {
    const r = await withTimeout(
      authenticate(raw, { ip: ip || undefined, helo: helo || undefined, sender: sender || undefined, mta: config.mta ?? 'mx.gosplitter.com', disableBimi: true }),
      AUTH_TIMEOUT_MS,
      'authenticate',
    )
    summary = summarize(r)
  } catch (e) {
    // DNS trouble is usually transient; let Postfix retry rather than deliver unauthenticated.
    log('authenticate failed', { rcpt, err: String(e) })
    return EX_TEMPFAIL
  }

  const ts = String(Date.now())
  const authB64 = Buffer.from(JSON.stringify(summary)).toString('base64url')
  const signature = sign(config.secret, ts, rcpt, authB64, raw)
  try {
    const res = await fetch(config.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'message/rfc822',
        'x-mx-timestamp': ts,
        'x-mx-rcpt': rcpt,
        'x-mx-auth': authB64,
        'x-mx-signature': signature,
      },
      body: raw,
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    })
    if (res.ok) {
      log('delivered', { rcpt, status: res.status, dmarc: summary.dmarc?.result, arc: summary.arc.result, sealer: summary.arc.sealer })
      return EX_OK
    }
    // 4xx from the Worker means it will never accept this message (bad signature/config): don't loop.
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      log('rejected by worker, dropped', { rcpt, status: res.status, body: (await res.text()).slice(0, 200) })
      return EX_OK
    }
    log('worker error, will retry', { rcpt, status: res.status })
    return EX_TEMPFAIL
  } catch (e) {
    log('post failed, will retry', { rcpt, err: String(e) })
    return EX_TEMPFAIL
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      log('crash', { err: String(e?.stack ?? e) })
      process.exit(EX_TEMPFAIL)
    },
  )
}
