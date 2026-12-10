/**
 * OAuth 2.1 for the MCP endpoint, so anyone can connect their own assistant (Claude, ChatGPT,
 * Cursor, …) to their own Splitter account without an API key.
 *
 * @cloudflare/workers-oauth-provider runs the protocol: discovery (/.well-known/*), dynamic client
 * registration and Client ID Metadata Documents, PKCE, tokens, refresh, revocation. We own the
 * authorize step, and the user signs in with the session they already have in the web app:
 *
 *   GET  /oauth/authorize   validate the request, start a consent (browser-bound cookie), and send
 *                           the browser to the web app's /connect screen (handle in the fragment)
 *   GET  /oauth/consent     (signed in) what the screen must show: app name, domain, redirect host
 *   POST /oauth/consent     (signed in, same browser) Allow or Deny → where to send the browser
 *
 * Grants are listed and revoked from the app (GET/DELETE /connections).
 */
import { AuthorizationError, CimdFetchError, getOAuthApi, OAuthProvider, type ConsentDescription, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider'

import type { Env } from './env.ts'
import { webUrl } from './env.ts'
import { mcpHandler } from './mcp.ts'
import { sha256Hex } from './security.ts'

export const SCOPE_READ = 'splitter:read'
export const SCOPE_WRITE = 'splitter:write'

let provider: OAuthProvider<Env> | null = null

const options = (env: Env, defaultHandler: ExportedHandler<Env>): OAuthProviderOptions<Env> => ({
    apiRoute: '/mcp',
    apiHandler: mcpHandler as never,
    defaultHandler,
    authorizeEndpoint: '/oauth/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    scopesSupported: [SCOPE_READ, SCOPE_WRITE, 'offline_access'],
    // Clients ask for both; the consent screen lets the user grant read-only instead.
    requiredScopes: [SCOPE_READ, SCOPE_WRITE],
    resourceMetadata: { resource: `${env.PUBLIC_URL}/mcp`, resource_name: 'Splitter' },
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: 3600,
    refreshTokenTTL: 90 * 86400,
})

/** Built once per isolate: the resource URL comes from PUBLIC_URL. */
export const oauthProvider = (env: Env, defaultHandler: ExportedHandler<Env>) => (provider ??= new OAuthProvider<Env>(options(env, defaultHandler)))

/** Cron: drop expired grants, tokens and abandoned registrations from OAUTH_KV. */
export const purgeOAuth = (env: Env) => getOAuthApi(options(env, { fetch: () => new Response(null, { status: 404 }) }), env).purgeExpiredData()

const consentKey = async (handle: string) => `splitter:consent:${await sha256Hex(handle)}`

const page = (message: string, status = 400) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Splitter</title><body style="font:16px system-ui;background:#000;color:#fff;display:grid;place-items:center;height:100vh;margin:0"><p style="max-width:28em;text-align:center">${message.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)}</p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } },
  )

/** GET /oauth/authorize */
export const startAuthorize = async (request: Request, env: Env) => {
  try {
    const oauth = env.OAUTH_PROVIDER
    const authRequest = await oauth.parseAuthRequest(request)
    const details = await oauth.describeConsent(authRequest)
    const consent = await oauth.beginConsent(authRequest)
    await env.OAUTH_KV.put(await consentKey(consent.handle), JSON.stringify(details), { expirationTtl: 600 })
    // the fragment never reaches a server log
    consent.headers.set('Location', `${webUrl(env)}/connect#handle=${encodeURIComponent(consent.handle)}`)
    return new Response(null, { status: 302, headers: consent.headers })
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302)
    if (error instanceof AuthorizationError) return page(error.description ?? 'This sign-in link is not valid.')
    if (error instanceof CimdFetchError) return page('This app could not be verified. Try again later.')
    throw error
  }
}

export type ConsentInfo = Pick<ConsentDescription, 'clientName' | 'clientDomain' | 'clientUri' | 'redirectHost' | 'redirectIsLoopback' | 'scope'>

/** GET /oauth/consent: what the consent screen shows. */
export const consentInfo = async (env: Env, handle: string): Promise<ConsentInfo | null> => {
  const raw = handle ? await env.OAUTH_KV.get(await consentKey(handle)) : null
  if (!raw) return null
  const d = JSON.parse(raw) as ConsentDescription
  return { clientName: d.clientName, clientDomain: d.clientDomain, clientUri: d.clientUri, redirectHost: d.redirectHost, redirectIsLoopback: d.redirectIsLoopback, scope: d.scope }
}

/** POST /oauth/consent: the user's answer. Returns where to send the browser, and cookies to set. */
export const decideConsent = async (request: Request, env: Env, userId: string, handle: string, decision: { approve: boolean; allowChanges: boolean }) => {
  const oauth = env.OAUTH_PROVIDER
  const info = await consentInfo(env, handle)
  try {
    if (!decision.approve) {
      const denied = await oauth.denyConsent(request, handle)
      return { redirectTo: denied.redirectTo, headers: denied.headers }
    }
    const scope = decision.allowChanges ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ]
    const approved = await oauth.approveConsent(request, handle, { scope })
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId,
      metadata: { clientName: info?.clientName ?? null, clientDomain: info?.clientDomain ?? null, approvedAt: Date.now() },
      scope: approved.request.scope,
      props: { userId },
    })
    return { redirectTo, headers: approved.headers }
  } catch (error) {
    if (error instanceof AuthorizationError) return { error: 'This request expired or was opened in another browser. Start connecting again from your app.' }
    throw error
  } finally {
    await env.OAUTH_KV.delete(await consentKey(handle))
  }
}

/** Connected assistants for the app's settings screen. */
export const listConnections = async (env: Env, userId: string) => {
  const out: { id: string; name: string; domain: string | null; canChange: boolean; connectedAt: number | null }[] = []
  let cursor: string | undefined
  do {
    const page = await env.OAUTH_PROVIDER.listUserGrants(userId, { cursor })
    for (const g of page.items) {
      const meta = (g.metadata ?? {}) as { clientName?: string | null; clientDomain?: string | null; approvedAt?: number }
      out.push({ id: g.id, name: meta.clientName || 'AI assistant', domain: meta.clientDomain ?? null, canChange: g.scope.includes(SCOPE_WRITE), connectedAt: meta.approvedAt ?? null })
    }
    cursor = page.cursor
  } while (cursor)
  return out.sort((a, b) => (b.connectedAt ?? 0) - (a.connectedAt ?? 0))
}

export const revokeAllConnections = async (env: Env, userId: string) => {
  for (const c of await listConnections(env, userId)) await env.OAUTH_PROVIDER.revokeGrant(c.id, userId)
}
