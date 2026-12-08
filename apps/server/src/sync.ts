import { handleSyncRequest, makeDurableObject } from '@livestore/sync-cf/cf-worker'
import type { SyncMessage } from '@livestore/sync-cf/common'
import { parseStoreId } from '@splitter/schema/ids'

import { ensureGroupAccess } from './db.ts'
import type { Env } from './env.ts'
import { verifyToken } from './security.ts'

/** Header the Worker sets after verifying the JWT; the DO is only reachable through the Worker. */
const USER_HEADER = 'x-splitter-user'

type EncodedEvent = { name: string; args: Record<string, unknown> }

const isMinor = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** Server-side invariants for group events. Throwing rejects the whole push. */
const validateGroupEvent = (e: EncodedEvent, userId: string) => {
  const a = e.args
  switch (e.name) {
    case 'v1.ExpenseAdded':
    case 'v1.ExpenseUpdated': {
      const payers = a.payers as { memberId: string; amount: number }[]
      const shares = a.shares as { memberId: string; amount: number }[]
      if (!isMinor(a.amount) || (a.amount as number) <= 0) throw new Error('Invalid expense amount')
      if (!Array.isArray(payers) || !Array.isArray(shares) || payers.length === 0 || shares.length === 0) throw new Error('Expense needs payers and shares')
      const paid = payers.reduce((s, p) => s + (isMinor(p.amount) ? p.amount : NaN), 0)
      const owed = shares.reduce((s, p) => s + (isMinor(p.amount) ? p.amount : NaN), 0)
      if (paid !== a.amount || owed !== a.amount) throw new Error('Expense totals do not add up')
      break
    }
    case 'v1.SettlementRecorded':
      if (!isMinor(a.amount) || (a.amount as number) <= 0 || a.from === a.to) throw new Error('Invalid settlement')
      break
    case 'v1.MemberClaimed':
      // you can only claim a member slot for yourself
      if (a.userId !== userId) throw new Error('Cannot claim a member for another user')
      break
    case 'v1.GroupCreated':
      if ((a.creator as { userId?: string })?.userId !== userId) throw new Error('Creator must be the pushing user')
      break
  }
}

export class SyncBackendDO extends makeDurableObject({
  forwardHeaders: [USER_HEADER],
  onPush: async (message: SyncMessage.PushRequest, { storeId, headers }) => {
    const userId = headers?.get(USER_HEADER)
    if (!userId) throw new Error('Unauthenticated push')
    const parsed = parseStoreId(storeId)
    if (!parsed) throw new Error('Unknown store')
    if (parsed.kind === 'user') {
      if (parsed.id !== userId) throw new Error('Not your store')
      return
    }
    for (const event of message.batch) validateGroupEvent(event as unknown as EncodedEvent, userId)
  },
}) {}

/**
 * Authenticate + authorise a LiveStore sync request, then hand it to the sync Durable Object.
 * user-<id> stores: only that user. group-<id> stores: registered members (first syncer registers the group).
 */
export const handleSync = async (request: Request, env: Env, ctx: ExecutionContext, searchParams: { storeId: string; payload?: unknown; transport: string }) => {
  const deny = (msg: string, status = 403) => new Response(msg, { status })
  const payload = searchParams.payload as { authToken?: string } | undefined
  if (!payload?.authToken) return deny('Missing auth token', 401)
  let userId: string
  try {
    userId = await verifyToken(env, payload.authToken)
  } catch {
    return deny('Invalid auth token', 401)
  }
  const store = parseStoreId(searchParams.storeId)
  if (!store) return deny('Unknown store id', 400)
  if (store.kind === 'user' && store.id !== userId) return deny('Not your store')
  if (store.kind === 'group' && !(await ensureGroupAccess(env, store.id, userId))) return deny('Not a member of this group')

  const headers = new Headers(request.headers)
  headers.set(USER_HEADER, userId)
  const forwarded = new Request(request, { headers })
  // biome-ignore lint: LiveStore's generic types are very deep; call through an untyped alias
  const handle = handleSyncRequest as unknown as (args: Record<string, unknown>) => Promise<Response>
  return handle({ request: forwarded, searchParams, env, ctx, syncBackendBinding: 'SYNC_BACKEND_DO' })
}
