import { matchSyncRequest, type CfTypes } from '@livestore/sync-cf/cf-worker'
import PostalMime from 'postal-mime'

import { getUserByInboundToken, listActiveMailConnections, updateMailConnection } from './db.ts'
import type { Env } from './env.ts'
import { accessTokenFor, startWatch, syncHistory } from './gmail.ts'
import { ingestEmail } from './ingest.ts'
import { app } from './routes.ts'
import { handleSync } from './sync.ts'

export { SyncBackendDO } from './sync.ts'

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const sync = matchSyncRequest(request as unknown as CfTypes.Request)
    if (sync) return handleSync(request, env, ctx, sync)
    return app.fetch(request, env, ctx)
  },

  /** Cron: renew Gmail watches before they expire (7 days) and poll as a safety net. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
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
    const user = await getUserByInboundToken(env, token)
    if (!user) {
      message.setReject('Unknown recipient')
      return
    }
    const parsed = await PostalMime.parse(await new Response(message.raw).arrayBuffer())
    const from = parsed.from?.address ?? message.from
    const subject = parsed.subject ?? ''
    // Gmail forwarding verification: keep the code so the app can show it.
    if (/forwarding-noreply@google\.com/i.test(from)) {
      const code = /#(\d{6,12})/.exec(subject)?.[1] ?? /confirmation code:\s*(\d+)/i.exec(parsed.text ?? '')?.[1] ?? ''
      const link = /(https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s"<>]+)/.exec(parsed.text ?? parsed.html ?? '')?.[1] ?? null
      await env.DB.prepare('INSERT OR REPLACE INTO forwarding_codes (user_id, code, link, received_at) VALUES (?, ?, ?, ?)').bind(user.id, code, link, Date.now()).run()
      return
    }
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
