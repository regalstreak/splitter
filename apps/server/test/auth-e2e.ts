/**
 * End-to-end auth checks against a running local server (`pnpm dev`, DEV_MODE=true so email codes
 * are returned instead of sent). Run: node --experimental-strip-types apps/server/test/auth-e2e.ts
 */
const S = process.env.SERVER ?? 'http://127.0.0.1:8791'
let failures = 0
const ok = (cond: unknown, msg: string) => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`)
  if (!cond) failures++
}

const req = async (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) => {
  const res = await fetch(`${S}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(opts.body !== undefined || opts.raw !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      // distinct fake IPs keep per-IP limits independent between runs of this script
      'cf-connecting-ip': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      ...opts.headers,
    },
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  })
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text)
  } catch {}
  return { status: res.status, json, headers: res.headers }
}

const emailLogin = async (email: string, device = 'e2e') => {
  const start = await req('POST', '/auth/email/start', { body: { email } })
  const code = start.json.devCode as string
  const v = await req('POST', '/auth/email/verify', { body: { email, code, name: 'E2E', device: { name: device, platform: 'test' } } })
  return { start, code, token: v.json.token as string, verify: v }
}

const run = async () => {
  const email = `e2e-${Date.now()}@example.com`

  console.log('\nserver')
  const root = await req('GET', '/')
  ok(root.status === 200 && (root.json.auth as Record<string, boolean>).email, 'health reports auth methods')
  ok(root.headers.get('x-content-type-options') === 'nosniff', 'security headers set')

  console.log('\nemail code sign-in')
  const start = await req('POST', '/auth/email/start', { body: { email } })
  ok(start.status === 200 && /^\d{6}$/.test(String(start.json.devCode)), 'code issued')
  ok((await req('POST', '/auth/email/start', { body: { email } })).status === 429, 'resend within 30s is throttled')
  ok((await req('POST', '/auth/email/start', { body: { email: 'not-an-email' } })).status === 400, 'invalid email rejected')
  const wrong = await req('POST', '/auth/email/verify', { body: { email, code: start.json.devCode === '000000' ? '111111' : '000000' } })
  ok(wrong.status === 401, 'wrong code rejected')
  const good = await req('POST', '/auth/email/verify', { body: { email, code: start.json.devCode, device: { name: 'Phone A', platform: 'ios' } } })
  ok(good.status === 200 && typeof good.json.token === 'string' && good.json.isNew === true, 'right code signs in (new account)')
  const tokenA = good.json.token as string
  ok((await req('POST', '/auth/email/verify', { body: { email, code: start.json.devCode } })).status === 401, 'code is single use')

  console.log('\nbrute force')
  const victim = `victim-${Date.now()}@example.com`
  await req('POST', '/auth/email/start', { body: { email: victim } })
  const statuses: number[] = []
  for (let i = 0; i < 6; i++) statuses.push((await req('POST', '/auth/email/verify', { body: { email: victim, code: String(100000 + i) } })).status)
  ok(statuses.slice(0, 5).every((s) => s === 401) && statuses[5] === 429, `locked after 5 wrong codes (${statuses.join(',')})`)

  console.log('\nsessions')
  ok((await req('GET', '/me', { token: tokenA })).status === 200, 'bearer token works')
  ok((await req('GET', `/me?token=${tokenA}`)).status === 401, 'token in query string is NOT accepted')
  ok((await req('GET', '/me', { token: 'x'.repeat(43) })).status === 401, 'garbage token rejected')
  await new Promise((r) => setTimeout(r, 31_000)) // resend cooldown
  const second = await emailLogin(email, 'Phone B')
  ok(second.verify.json.isNew === false, 'same email → same account')
  const tokenB = second.token
  const list = await req('GET', '/auth/sessions', { token: tokenB })
  const sessions = list.json.sessions as { id: string; deviceName: string; current: boolean }[]
  ok(sessions.length === 2 && sessions.some((s) => s.current && s.deviceName === 'Phone B'), 'both devices listed')
  ok((await req('POST', '/auth/logout-all', { token: tokenB })).status === 200, 'sign out other devices')
  ok((await req('GET', '/me', { token: tokenA })).status === 401, 'other device is signed out')
  ok((await req('GET', '/me', { token: tokenB })).status === 200, 'current device still signed in')

  console.log('\noauth hardening')
  ok((await req('GET', '/auth/google/start')).status !== 302, 'google start without PKCE challenge does not redirect')
  ok((await req('GET', '/auth/google/start?code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&redirect=https://evil.example')).headers.get('location')?.includes('evil') !== true, 'redirect param is ignored')
  ok((await req('POST', '/auth/exchange', { body: { code: 'nope', codeVerifier: 'x'.repeat(43) } })).status === 401, 'bogus auth code rejected')
  ok((await req('POST', '/mail/gmail/complete', { token: tokenB, body: { code: 'nope', codeVerifier: 'x'.repeat(43) } })).status === 401, 'bogus gmail code rejected')
  ok((await req('POST', '/gmail/push', { body: { message: { data: btoa('{"emailAddress":"a@b.com"}') } } })).status === 403, 'unauthenticated Pub/Sub push rejected')

  console.log('\ninput handling')
  ok((await req('PUT', '/me/push-token', { token: tokenB, body: { token: 'not-a-token', platform: 'ios' } })).status === 400, 'malformed push token rejected')
  ok((await req('PUT', '/me/push-token', { token: tokenB, body: { token: 'ExponentPushToken[abcdefghijklmnop]', platform: 'ios' } })).status === 200, 'valid push token saved')
  ok((await req('POST', '/auth/email/start', { raw: '{not json' })).status === 400, 'malformed JSON is a 400')
  ok((await req('POST', '/auth/email/start', { raw: JSON.stringify({ email: 'x'.repeat(300_000) }) })).status === 413, 'oversized body rejected')
  const err = await req('GET', '/inbox/does-not-exist', { token: tokenB })
  ok(err.status === 404 && !JSON.stringify(err.json).includes('D1'), 'errors do not leak internals')

  console.log('\ninvites')
  ok((await req('POST', '/groups/join', { token: tokenB, body: { code: 'ZZZZZZZZZZ' } })).status === 404, 'unknown invite rejected')
  const codes: number[] = []
  for (let i = 0; i < 21; i++) codes.push((await req('POST', '/groups/join', { token: tokenB, body: { code: `AAAAAAAA${i}` } })).status)
  ok(codes.at(-1) === 429, 'invite guessing is rate limited')
  ok((await req('GET', '/groups/AAAAAAAAAAAAAAAA/invite', { token: tokenB })).status === 403, 'cannot read invite of a group you are not in')

  console.log('\naccount deletion')
  ok((await req('DELETE', '/me', { token: tokenB, body: {} })).status === 400, 'deletion requires confirmation')
  ok((await req('DELETE', '/me', { token: tokenB, body: { confirm: 'DELETE' } })).status === 200, 'account deleted')
  ok((await req('GET', '/me', { token: tokenB })).status === 401, 'sessions gone after deletion')
  await new Promise((r) => setTimeout(r, 31_000))
  const again = await emailLogin(email)
  ok(again.verify.json.isNew === true, 'signing in again creates a fresh account')

  console.log(failures ? `\n${failures} CHECK(S) FAILED ❌` : '\nALL AUTH CHECKS PASSED ✅')
  process.exit(failures ? 1 : 0)
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
