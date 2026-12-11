import { handleSyncRequest, makeDurableObject } from '@livestore/sync-cf/cf-worker'
import type { SyncMessage } from '@livestore/sync-cf/common'
import { parseStoreId } from '@splitter/schema/ids'

import { authenticate, rateLimit } from './auth.ts'
import { applyOps, authorizeGroupPush, ForbiddenEvent, loadGroupState } from './authz.ts'
import { ensureGroupAccess, isGroupMember } from './db.ts'
import { notifyGroupActivity } from './group-notify.ts'
import type { Env } from './env.ts'
import { verifyInternalSyncToken } from './security.ts'

/** Header the Worker sets after authenticating the session; the DO is only reachable through the Worker. */
const USER_HEADER = 'x-splitter-user'

/** The DO callbacks don't receive `env`; every DO instance in this isolate shares the same bindings. */
let doEnv: Env | null = null
/** Live DO states by id, so a callback can close sockets of a user who lost access. */
const liveStates = new Map<string, DurableObjectState>()

/**
 * Who is acting. Sockets and HTTP from apps: the header the Worker set after checking the session.
 * No headers means Durable Object RPC, which only `rpcAs` below lets through, after verifying a
 * signed server token and the user's access; those callers validate their own events first.
 */
const INTERNAL = Symbol('internal')
const actingUser = (headers: ReadonlyMap<string, string> | undefined): string | typeof INTERNAL | null => (headers ? (headers.get(USER_HEADER) ?? null) : INTERNAL)

/** Close every WebSocket on this DO that belongs to `userId`. */
const kickSockets = (state: DurableObjectState, userId: string) => {
  for (const ws of state.getWebSockets()) {
    try {
      // LiveStore stores the attachment as a JSON string ({ storeId, payload, headers, ... }).
      const raw = ws.deserializeAttachment() as unknown
      const att = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { headers?: Record<string, string> } | null
      if (att?.headers?.[USER_HEADER] === userId) ws.close(4003, 'Access revoked')
    } catch {
      // ignore sockets without our attachment
    }
  }
}

const Base = makeDurableObject({
  forwardHeaders: [USER_HEADER],
  onPush: async (message: SyncMessage.PushRequest, { storeId, headers }) => {
    const userId = actingUser(headers)
    if (!userId) throw new Error('Unauthenticated push')
    // server-side client (MCP): access checked in rpcAs, events checked + recorded by the caller
    if (userId === INTERNAL) return
    const parsed = parseStoreId(storeId)
    if (!parsed) throw new Error('Unknown store')
    if (parsed.kind === 'user') {
      if (parsed.id !== userId) throw new Error('Not your store')
      return
    }
    const env = doEnv
    if (!env) throw new Error('Sync backend not initialised')
    // Membership is re-checked on every push (covers sockets opened before a removal).
    if (!(await isGroupMember(env, parsed.id, userId))) throw new Error('Not a member of this group')
    try {
      const state = await loadGroupState(env.DB, parsed.id)
      const { ops } = authorizeGroupPush(state, message.batch as never, userId)
      await applyOps(env.DB, parsed.id, ops)
      // tell the other people involved; off the sync path so a slow push service never delays sync
      const live = liveStates.get(env.SYNC_BACKEND_DO.idFromName(storeId).toString())
      const notify = notifyGroupActivity(env, parsed.id, userId, message.batch as never, state).catch((e) => console.error('group notify failed', e))
      live?.waitUntil?.(notify)
      const revoked = ops.flatMap((o) => (o.type === 'revokeAccess' ? [o.userId] : []))
      if (revoked.length) {
        if (live) for (const u of revoked) kickSockets(live, u)
      }
    } catch (e) {
      if (e instanceof ForbiddenEvent) console.warn('rejected group push', parsed.id, userId, e.message)
      throw e
    }
  },
  onPull: async (_message, { storeId, headers }) => {
    const userId = actingUser(headers)
    const parsed = parseStoreId(storeId)
    if (!userId || !parsed) throw new Error('Unauthenticated pull')
    if (userId === INTERNAL) return
    if (parsed.kind === 'user' && parsed.id !== userId) throw new Error('Not your store')
    if (parsed.kind === 'group' && doEnv && !(await isGroupMember(doEnv, parsed.id, userId))) throw new Error('Not a member of this group')
  },
})

export class SyncBackendDO extends Base {
  constructor(state: DurableObjectState, env: Env) {
    super(state as never, env as never)
    doEnv = env
    liveStates.set(state.id.toString(), state)
  }

  /** Plain DO-RPC sync is closed: server-side clients must say who they act for (`rpcAs`). */
  override async rpc(_payload: Uint8Array): Promise<never> {
    throw new Error('Use rpcAs')
  }

  /**
   * DO-RPC sync for a server-side LiveStore client acting for one user (store-client.ts). The token
   * is an HMAC over (user, store) that only this Worker can mint; access is re-checked every call.
   */
  async rpcAs(token: string, storeId: string, payload: Uint8Array) {
    const env = doEnv
    const ctx = (this as unknown as { ctx: DurableObjectState }).ctx
    if (!env) throw new Error('Sync backend not initialised')
    const userId = await verifyInternalSyncToken(env, token, storeId)
    const store = parseStoreId(storeId)
    if (!userId || !store || !ctx.id.equals(env.SYNC_BACKEND_DO.idFromName(storeId))) throw new Error('Forbidden')
    if (store.kind === 'user' ? store.id !== userId : !(await isGroupMember(env, store.id, userId))) throw new Error('Forbidden')
    return (Base.prototype as unknown as { rpc: (p: Uint8Array) => Promise<unknown> }).rpc.call(this, payload)
  }

  /** RPC: drop live connections of a user who left / was removed / deleted their account. */
  async kickUser(userId: string) {
    kickSockets((this as unknown as { ctx: DurableObjectState }).ctx, userId)
  }

  /** RPC: erase this store entirely (account deletion of a user store). */
  async wipe() {
    const ctx = (this as unknown as { ctx: DurableObjectState }).ctx
    for (const ws of ctx.getWebSockets()) ws.close(4004, 'Deleted')
    await ctx.storage.deleteAll()
  }
}

type SyncStub = DurableObjectStub & { kickUser(userId: string): Promise<void>; wipe(): Promise<void>; rpcAs(token: string, storeId: string, payload: Uint8Array): Promise<unknown> }
export const syncStub = (env: Env, storeId: string) => env.SYNC_BACKEND_DO.get(env.SYNC_BACKEND_DO.idFromName(storeId)) as SyncStub

/**
 * Authenticate + authorise a LiveStore sync request, then hand it to the sync Durable Object.
 * user-<id> stores: only that user. group-<id> stores: members (first syncer registers the group).
 */
export const handleSync = async (request: Request, env: Env, ctx: ExecutionContext, searchParams: { storeId: string; payload?: unknown; transport: string }) => {
  const deny = (msg: string, status = 403) => new Response(msg, { status })
  const payload = searchParams.payload as { authToken?: string } | undefined
  const session = await authenticate(env, payload?.authToken)
  if (!session) return deny('Invalid or expired session', 401)
  const { userId } = session
  const store = parseStoreId(searchParams.storeId)
  if (!store) return deny('Unknown store id', 400)
  if (store.kind === 'user' && store.id !== userId) return deny('Not your store')
  if (store.kind === 'group') {
    let ok = await isGroupMember(env, store.id, userId)
    // A never-seen group id registers the caller as its creator (offline group creation). Rate limited.
    if (!ok && (await rateLimit(env, `group-create:${userId}`, 30, 864e5))) ok = await ensureGroupAccess(env, store.id, userId)
    if (!ok) return deny('Not a member of this group')
  }

  const headers = new Headers(request.headers)
  headers.set(USER_HEADER, userId)
  const forwarded = new Request(request, { headers })
  // biome-ignore lint: LiveStore's generic types are very deep; call through an untyped alias
  const handle = handleSyncRequest as unknown as (args: Record<string, unknown>) => Promise<Response>
  return handle({ request: forwarded, searchParams, env, ctx, syncBackendBinding: 'SYNC_BACKEND_DO' })
}
