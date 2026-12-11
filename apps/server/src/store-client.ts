/**
 * Writes for the MCP endpoint (AI assistants), on the same engine the apps use (scopes.ts):
 * commands checked with the same permissions as a phone's. Reads live in mcp.ts (index lookups).
 */
import { DurableObject } from 'cloudflare:workers'
import { newId, parseStoreId } from '@splitter/schema'

import type { Env } from './env.ts'
import { authStateOf, commit } from './scopes.ts'
import { notifyGroupActivity } from './group-notify.ts'

export type StoredEvent = { name: string; args: Record<string, unknown> }

const SAFE = 'splitter:'
/** A message safe to show the user (validation, permissions). */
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

const scopeOf = (storeId: string) => {
  const p = parseStoreId(storeId)
  if (!p) throw new StoreClientError('Unknown store')
  return { kind: p.kind, id: p.id, scope: `${p.kind === 'group' ? 'g' : 'u'}:${p.id}` }
}

export const storeClient = (env: Env, actingUserId: string, _storeId: string) => ({
  /** Apply commands as the acting user; any rejection is reported to the assistant. */
  async commit(_userId: string, storeId: string, events: StoredEvent[]): Promise<void> {
    const { kind, id, scope } = scopeOf(storeId)
    const out = await commit(
      env,
      scope,
      actingUserId,
      events.map((e) => ({ id: newId(20), name: e.name, args: e.args })),
    )
    const failed = out.results.find((r) => !r.ok)
    if (failed && !failed.ok) throw new StoreClientError(failed.error)
    if (kind === 'group' && out.applied.length) await notifyGroupActivity(env, id, actingUserId, out.applied, authStateOf(out.doc)).catch(() => {})
  },
  async wipe() {},
})

/** Kept only so the existing Durable Object binding stays valid; no longer used. */
export class StoreClientDO extends DurableObject<Env> {
  async wipe() {
    await this.ctx.storage.deleteAll()
  }
}
