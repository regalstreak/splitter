/**
 * End-to-end MCP checks against a running local server (`pnpm dev`, DEV_MODE=true so email codes
 * come back in the response). Does what Claude / ChatGPT do, without a browser:
 * dynamic registration → /oauth/authorize → consent (signed-in user, same "browser") → token →
 * tools over Streamable HTTP → disconnect from the app → token refused.
 *
 *   node --experimental-strip-types apps/server/test/mcp-e2e.ts
 */
import { createHash, randomBytes } from 'node:crypto'

const API = process.env.API ?? 'http://localhost:8791'
const REDIRECT = 'http://127.0.0.1:7777/callback'
let failed = 0
const check = (ok: boolean, label: string, detail?: unknown) => {
  console.log(`${ok ? '✓' : '✗'} ${label}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`)
  if (!ok) failed++
}
const json = async (r: Response) => {
  const text = await r.text()
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text.slice(0, 200), status: r.status }
  }
}

// a fresh user
const email = `mcp.${Date.now()}@example.com`
const start = await json(await fetch(`${API}/auth/email/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }))
const signin = await json(await fetch(`${API}/auth/email/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: start.devCode, device: { name: 'mcp-e2e' } }) }))
const session = signin.token as string
check(Boolean(session), 'signed in')
const authed = (init: RequestInit = {}) => ({ ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${session}`, ...(init.headers ?? {}) } })

// discovery
const prm = await json(await fetch(`${API}/.well-known/oauth-protected-resource/mcp`))
check(prm.resource === `${API}/mcp`, 'protected resource metadata', prm)
const unauth = await fetch(`${API}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
check(unauth.status === 401 && (unauth.headers.get('www-authenticate') ?? '').includes('resource_metadata'), '/mcp without a token → 401 challenge')

// dynamic client registration
const reg = await json(await fetch(`${API}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'e2e assistant', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) }))
check(Boolean(reg.client_id), 'client registered')

// authorize → consent
const verifier = randomBytes(32).toString('base64url')
const challenge = createHash('sha256').update(verifier).digest('base64url')
const authorize = await fetch(
  `${API}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', scope: 'splitter:read splitter:write', state: 's1', resource: `${API}/mcp` })}`,
  { redirect: 'manual' },
)
const location = authorize.headers.get('location') ?? ''
const handle = new URLSearchParams(location.split('#')[1] ?? '').get('handle') ?? ''
const cookie = (authorize.headers.get('set-cookie') ?? '').split(';')[0]!
check(authorize.status === 302 && location.includes('/connect#handle=') && Boolean(cookie), 'authorize → web consent screen', { status: authorize.status, location })

const info = await json(await fetch(`${API}/oauth/consent?handle=${encodeURIComponent(handle)}`, authed()))
check(info.clientName === 'e2e assistant' && info.redirectIsLoopback === true, 'consent info', info)

const stolen = await json(await fetch(`${API}/oauth/consent`, authed({ method: 'POST', body: JSON.stringify({ handle, approve: true, allowChanges: true }) })))
check(Boolean(stolen.error), 'consent refused without the browser cookie', stolen)

const decided = await json(await fetch(`${API}/oauth/consent`, authed({ method: 'POST', headers: { cookie }, body: JSON.stringify({ handle, approve: true, allowChanges: true }) })))
const back = new URL(decided.redirectTo ?? 'http://x/')
check(back.origin + back.pathname === REDIRECT && back.searchParams.get('state') === 's1' && Boolean(back.searchParams.get('code')), 'approved → redirect with code', decided)

// token
const tok = await json(
  await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code') ?? '', redirect_uri: REDIRECT, client_id: reg.client_id, code_verifier: verifier, resource: `${API}/mcp` }),
  }),
)
check(Boolean(tok.access_token) && tok.scope.includes('splitter:write'), 'access token', tok)

// MCP
let id = 0
const rpc = async (method: string, params: unknown = {}) =>
  fetch(`${API}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok.access_token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  })
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await json(await rpc('tools/call', { name, arguments: args }))
  return { error: Boolean(r.result?.isError), data: JSON.parse(r.result?.content?.[0]?.text ?? 'null') }
}

const init = await json(await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } }))
check(init.result?.serverInfo?.name === 'splitter', 'initialize', init)
const tools = (await json(await rpc('tools/list'))).result?.tools?.map((t: { name: string }) => t.name) ?? []
check(tools.includes('add_expense') && tools.includes('spending_summary'), `tools/list (${tools.length})`, tools)

const groups = await call('list_groups')
check(!groups.error && Array.isArray(groups.data) && groups.data.length === 0, 'list_groups (new user: none)', groups)

const spend = await call('add_spend', { merchant: 'Chai Point', amount: 120.5, category: 'eating_out' })
check(!spend.error && spend.data.added.amount === '₹120.50', 'add_spend', spend)

const listed = await call('list_transactions', { search: 'chai' })
check(listed.data?.total === 1 && listed.data.transactions[0].id === spend.data.added.id, 'list_transactions sees it (round trip through sync)', listed)

const recat = await call('set_transaction_category', { transaction_id: spend.data.added.id, category: 'groceries' })
const after = await call('list_transactions', { search: 'chai' })
check(!recat.error && after.data.transactions[0].category === 'Groceries', 'set_transaction_category', after)

const summary = await call('spending_summary', {})
check(summary.data?.total === '₹120.50', 'spending_summary counts it', summary)

const noGroup = await call('add_expense', { group: 'Nope', description: 'x', amount: 10 })
check(noGroup.error && /No group/.test(noGroup.data.error), 'add_expense to a group you are not in → error', noGroup)

const foreign = await call('get_group', { group: 'rnXsh4YFTnaGEMD9' })
check(foreign.error, "another user's group id → error", foreign)

// disconnect from the app → token refused
const conns = await json(await fetch(`${API}/connections`, authed()))
check(conns.connections?.length === 1, 'connection listed in the app', conns)
await fetch(`${API}/connections/${conns.connections[0].id}`, authed({ method: 'DELETE' }))
check((await rpc('tools/list')).status === 401, 'disconnected → 401')

console.log(failed ? `\n${failed} MCP CHECK(S) FAILED ❌` : '\nALL MCP CHECKS PASSED ✅')
process.exit(failed ? 1 : 0)
