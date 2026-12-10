import { matchSyncRequest, type CfTypes } from '@livestore/sync-cf/cf-worker'
import PostalMime from 'postal-mime'

import { isBankSender } from '@splitter/core'

import { cleanupAuth } from './auth.ts'
import { getUserByInboundToken, listActiveMailConnections, updateMailConnection } from './db.ts'
import { configProblems, type Env } from './env.ts'
import { isAuthenticFrom, trustedAuthResults } from './inbound-auth.ts'
import { accessTokenFor, startWatch, syncHistory } from './gmail.ts'
import { ingestEmail } from './ingest.ts'
import { oauthProvider, purgeOAuth } from './oauth.ts'
import { app as api } from './routes.ts'
import { handleSync } from './sync.ts'
import { serveWeb, wantsWeb } from './web.ts'

export { SyncBackendDO } from './sync.ts'
export { StoreClientDO } from './store-client.ts'

/** Everything that isn't the OAuth protocol or /mcp: web app, sync, API. */
const app: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    if (wantsWeb(request, env)) return serveWeb(request, env)
    if (request.headers.get('content-length') && Number(request.headers.get('content-length')) > 1_000_000) return new Response('Payload too large', { status: 413 })
    const sync = matchSyncRequest(request as unknown as CfTypes.Request)
    if (sync) return handleSync(request, env, ctx, sync)
    return api.fetch(request, env, ctx)
  },
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // www.<domain> → <domain>, keeping the path
    const url = new URL(request.url)
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4)
      return Response.redirect(url.toString(), 301)
    }
    const problems = configProblems(env)
    if (problems.length) {
      console.error('server misconfigured', problems)
      return new Response('Service unavailable', { status: 503 })
    }
    // OAuth (discovery, register, token) and /mcp first; the rest falls through to `app`
    return oauthProvider(env, app).fetch(request, env, ctx)
  },

  /** Cron: renew Gmail watches before they expire (7 days) and poll as a safety net. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cleanupAuth(env).catch((e) => console.error('auth cleanup failed', e)))
    ctx.waitUntil(purgeOAuth(env).catch((e) => console.error('oauth purge failed', e)))
    const conns = await listActiveMailConnections(env)
    for (const conn of conns) {
      ctx.waitUntil(
        (async () => {
          if (env.GMAIL_PUBSUB_TOPIC && (!conn.watch_expires_at || conn.watch_expires_at - Date.now() < 2 * 864e5)) {
            const token = await accessTokenFor(env, conn)
            const w = await startWatch(env, token)
            await updateMailConnection(env, conn.user_id, 'gmail', { watch_expires_at: Number(w.expiration) })
          }
          // Without Pub/Sub, polling is the only trigger; with it, poll rarely as a safety net.
          const stale = !conn.last_sync_at || Date.now() - conn.last_sync_at > (env.GMAIL_PUBSUB_TOPIC ? 6 * 3600e3 : 9 * 60e3)
          if (stale) await syncHistory(env, conn.user_id, { notify: true })
        })().catch((e) => console.error('cron mail sync failed', conn.user_id, e)),
      )
    }
  },

  /**
   * Inbound email (Cloudflare Email Routing → this Worker). Users forward bank alerts to
   * t_<token>@<INBOUND_EMAIL_DOMAIN>; works with any mail provider, no Gmail API needed.
   */
  async email(message: ForwardableEmailMessage, env: Env) {
    const local = message.to.split('@')[0]!.toLowerCase()
    const token = local.replace(/^t[_-]/, '')
    // Unknown or malformed recipients are dropped silently (a bounce would let senders probe tokens).
    if (!/^[a-z0-9]{20}$/.test(token)) return
    const user = await getUserByInboundToken(env, token)
    if (!user) return
    if (message.rawSize > 2_000_000) return
    const parsed = await PostalMime.parse(await new Response(message.raw).arrayBuffer())
    const from = parsed.from?.address ?? ''
    const subject = parsed.subject ?? ''
    // Only trust the sender if Cloudflare authenticated it (DMARC/DKIM aligned with the From domain).
    const auth = trustedAuthResults(parsed.headers)
    if (!isAuthenticFrom(auth, from)) {
      console.warn('inbound email rejected: unauthenticated sender', user.id, from.split('@')[1])
      return
    }
    // Gmail forwarding verification: keep the code so the app can show it.
    if (from.toLowerCase() === 'forwarding-noreply@google.com') {
      const code = /#(\d{6,12})/.exec(subject)?.[1] ?? /confirmation code:\s*(\d+)/i.exec(parsed.text ?? '')?.[1] ?? ''
      const link = /(https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s"<>]+)/.exec(parsed.text ?? parsed.html ?? '')?.[1] ?? null
      await env.DB.prepare('INSERT OR REPLACE INTO forwarding_codes (user_id, code, link, received_at) VALUES (?, ?, ?, ?)').bind(user.id, code, link, Date.now()).run()
      return
    }
    // Only bank and card alert senders become transactions.
    if (!isBankSender(from)) return
    await ingestEmail(
      env,
      user.id,
      {
        messageId: parsed.messageId ?? `fwd-${crypto.randomUUID()}`,
        from,
        subject,
        text: parsed.text ?? undefined,
        html: parsed.html ?? undefined,
        date: parsed.date ? Date.parse(parsed.date) : Date.now(),
        source: 'forward',
      },
      { notify: true },
    )
  },
} satisfies ExportedHandler<Env>
