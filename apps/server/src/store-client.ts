/**
 * Server-side LiveStore client, one Durable Object per (user, store).
 *
 * The apps keep everything in LiveStore event logs that sync through `SyncBackendDO`. To read or
 * change that data from the server (the MCP endpoint), this DO runs a real LiveStore client: it
 * pulls the store into its own SQLite, answers queries, and commits events the same way the
 * phone does. It talks to the sync backend over DO RPC with a signed payload naming the user, so
 * the backend applies the same membership and authorisation checks as for a phone.
 *
 * Each call boots the store (incremental: the event log and state persist in this DO's storage),
 * pulls what's new, does its work and shuts down. Calls are serialised per DO.
 */
import { DurableObject } from 'cloudflare:workers'
import { makeAdapter } from '@livestore/adapter-cloudflare'
import { createStorePromise, type Store } from '@livestore/livestore'
import { handleSyncUpdateRpc, makeDoRpcSync } from '@livestore/sync-cf/client'
import { groupEvents, groupSchema, groupTables, parseStoreId, userEvents, userSchema, userTables } from '@splitter/schema'

import { applyOps, authorizeGroupPush, ForbiddenEvent, loadGroupState } from './authz.ts'
import type { Env } from './env.ts'
import { internalSyncToken } from './security.ts'
import { syncStub } from './sync.ts'

export type StoredEvent = { name: string; args: Record<string, unknown> }

const TABLES = { user: userTables, group: groupTables } as const
const EVENTS = { user: userEvents, group: groupEvents } as const
const SCHEMAS = { user: userSchema, group: groupSchema } as const

/**
 * A message safe to show the user (validation, permissions). Error classes don't survive DO RPC,
 * so the message carries a marker the caller strips (see `userMessage`).
 */
const SAFE = 'splitter:'
export class StoreClientError extends Error {
  constructor(message: string) {
    super(`${SAFE} ${message}`)
  }
}
/** The user-facing part of an error from a store client, or null for internal failures. */
export const userMessage = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  const i = m.indexOf(SAFE)
  return i >= 0 ? m.slice(i + SAFE.length).trim() : null
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class StoreClientDO extends DurableObject<Env> {
  private queue: Promise<unknown> = Promise.resolve()

  /** Serialise: two LiveStore clients must never run on one storage at once. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  private async open(userId: string, storeId: string) {
    const kind = parseStoreId(storeId)?.kind
    if (!kind) throw new StoreClientError('Unknown store')
    // A previous commit never reached the backend (rejected or timed out): start from the server's copy.
    const reset = (await this.ctx.storage.get<boolean>('dirty')) === true
    const token = await internalSyncToken(this.env, userId, storeId)
    const adapter = makeAdapter({
      storage: this.ctx.storage as never,
      clientId: `srv-${this.ctx.id.toString().slice(0, 16)}`,
      sessionId: 'srv',
      resetPersistence: reset,
      syncOptions: {
        backend: makeDoRpcSync({
          // every sync call goes through the backend's gated rpcAs, naming the user
          getSyncBackendStub: () => {
            const stub = syncStub(this.env, storeId)
            return { rpc: (payload: Uint8Array) => stub.rpcAs(token, storeId, payload) } as never
          },
          durableObjectState: this.ctx as never,
          durableObjectContext: { bindingName: 'STORE_CLIENT_DO', durableObjectId: this.ctx.id.toString() },
        }),
        livePull: false,
        // block until the store has caught up with the server (bounded)
        initialSyncOptions: { _tag: 'Blocking', timeout: 20_000 },
      },
    })
    const store = (await createStorePromise({
      schema: SCHEMAS[kind] as never,
      adapter,
      storeId,
      batchUpdates: (run: () => void) => run(),
      disableDevtools: true,
      logLevel: 'Warning',
    } as never)) as Store
    if (reset) await this.ctx.storage.delete('dirty')
    return { store, kind }
  }

  /** Rows of the named tables (soft-deleted rows included; callers filter). */
  async read(userId: string, storeId: string, tables: string[]): Promise<Record<string, unknown[]>> {
    return this.exclusive(async () => {
      const { store, kind } = await this.open(userId, storeId)
      try {
        const defs = TABLES[kind] as Record<string, unknown>
        const out: Record<string, unknown[]> = {}
        for (const name of tables) {
          const table = defs[name]
          if (!table || name === 'ui') throw new StoreClientError(`Unknown table ${name}`)
          out[name] = [...(store.query(table as never) as unknown[])]
        }
        return out
      } finally {
        await store.shutdownPromise().catch(() => {})
      }
    })
  }

  /**
   * Commit events as `userId`, then wait until the sync backend has accepted them. Group events are
   * checked with the backend's own rules first, so a forbidden change never enters the local log.
   */
  async commit(userId: string, storeId: string, events: StoredEvent[]): Promise<void> {
    return this.exclusive(async () => {
      const parsed = parseStoreId(storeId)
      if (!parsed) throw new StoreClientError('Unknown store')
      if (parsed.kind === 'group') {
        // the backend trusts this caller's pushes, so apply its rules here and record the result
        // (who created what, who is involved) before the events can reach anyone
        try {
          const { ops } = authorizeGroupPush(await loadGroupState(this.env.DB, parsed.id), events, userId)
          await applyOps(this.env.DB, parsed.id, ops)
        } catch (e) {
          if (e instanceof ForbiddenEvent) throw new StoreClientError(e.message)
          throw e
        }
      }
      const { store, kind } = await this.open(userId, storeId)
      try {
        const defs = EVENTS[kind] as Record<string, (args: never) => unknown>
        const byName = new Map(Object.values(defs).map((def) => [(def as unknown as { name: string }).name, def]))
        const built = events.map((e) => {
          const def = byName.get(e.name)
          if (!def) throw new StoreClientError(`Unknown event ${e.name}`)
          return def(e.args as never)
        })
        store.commit(...(built as never[]))
        // wait for the leader to push upstream (pending → 0)
        const dev = (store as unknown as { _dev: { syncStates: () => Promise<{ leader: { pending: unknown[] } }> } })._dev
        const deadline = Date.now() + 15_000
        try {
          while (Date.now() < deadline) {
            const { leader } = await dev.syncStates()
            if (leader.pending.length === 0) return
            await sleep(100)
          }
        } catch (e) {
          console.error('store client push failed', storeId, e)
        }
        // never leave an unsynced event behind: the next call starts from the server's copy
        await this.ctx.storage.put('dirty', true)
        throw new StoreClientError('The change could not be saved. Try again.')
      } finally {
        await store.shutdownPromise().catch(() => {})
      }
    })
  }

  /** Erase this copy (account deletion, or the user left the group). */
  async wipe() {
    return this.exclusive(() => this.ctx.storage.deleteAll())
  }

  /** Live-pull callback from the sync backend (unused with livePull off; kept for completeness). */
  async syncUpdateRpc(payload: Uint8Array<ArrayBuffer>) {
    await handleSyncUpdateRpc(this.ctx as never, payload)
  }
}

type StoreClientStub = DurableObjectStub & {
  read(userId: string, storeId: string, tables: string[]): Promise<Record<string, unknown[]>>
  commit(userId: string, storeId: string, events: StoredEvent[]): Promise<void>
  wipe(): Promise<void>
}

/** One client DO per user and store: a user's copy of a shared group is theirs alone. */
export const storeClient = (env: Env, userId: string, storeId: string) =>
  env.STORE_CLIENT_DO.get(env.STORE_CLIENT_DO.idFromName(`${userId}|${storeId}`)) as StoreClientStub
