/**
 * End-to-end sync test against a running `wrangler dev` (pnpm --filter @splitter/server dev).
 *   node --experimental-strip-types apps/server/test/sync-e2e.ts
 *
 * Users (Neil, Rahul, Mallory) with real sessions (dev-mode test accounts):
 *  1. Neil creates a group OFFLINE (sync backend unreachable) and adds an expense.
 *  2. Neil comes online → events are pushed; the group gets auto-registered.
 *  3. Rahul joins via invite code, both commit concurrently, both converge to the same balances.
 *  4. Authorisation: Rahul can't open Neil's user store; a stranger can't open the group;
 *     a push with an invalid expense (totals don't add up) is rejected.
 *  5b. Tampered clients: forged actor, swapping a friend's UPI ID, stealing a claimed member slot,
 *      adding a "member" bound to another account — all rejected by the server.
 *  8. Removal: Neil removes Rahul → Rahul loses access to the group immediately.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { makeAdapter } from '@livestore/adapter-node'
import { createStorePromise, type Store } from '@livestore/livestore'
import { makeWsSync } from '@livestore/sync-cf/client'
import { computeShares } from '@splitter/core'
import { groupEvents, groupSchema, groupTables, summarizeGroup, SyncPayload, userEvents, userSchema, userTables } from '@splitter/schema'

const API = process.env.API ?? 'http://127.0.0.1:8791'
const WS = API.replace(/^http/, 'ws')
const DEAD = 'ws://127.0.0.1:9' // nothing listens here → "offline"

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'splitter-e2e-'))
  dirs.push(d)
  return d
}

const signup = async (name: string) => {
  const res = await fetch(`${API}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  return (await res.json()) as { token: string; user: { id: string } }
}

const api = async <T>(token: string, path: string, init: RequestInit = {}) => {
  const res = await fetch(`${API}${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })
  return (await res.json()) as T
}

const open = async <S extends typeof groupSchema | typeof userSchema>(schema: S, storeId: string, token: string, dir: string, url = WS, clientId?: string) =>
  createStorePromise({
    adapter: makeAdapter({ storage: { type: 'fs', baseDirectory: dir }, clientId, sync: { backend: makeWsSync({ url }) } }),
    schema,
    storeId,
    syncPayloadSchema: SyncPayload,
    syncPayload: { authToken: token },
    logLevel: 'None',
  }) as Promise<Store<S>>

const waitFor = async (label: string, check: () => boolean, ms = 15_000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${label}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  console.log(`  ✓ ${label} (${Date.now() - start}ms)`)
}

const leaderPending = async (s: { _dev: { syncStates: () => Promise<{ leader: { pending: readonly unknown[] } }> } }) => (await s._dev.syncStates()).leader.pending.length

const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
  console.log(`  ✓ ${msg}`)
}

const main = async () => {
  const neil = await signup('Neil')
  const rahul = await signup('Rahul')
  const stranger = await signup('Mallory')
  const groupId = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const gStore = `group-${groupId}`
  const at = Date.now()

  console.log('1. Offline: Neil creates a group and an expense with no connection')
  const neilDir = tmp()
  let neilGroup = await open(groupSchema, gStore, neil.token, neilDir, DEAD, 'neilphone')
  neilGroup.commit(
    groupEvents.groupCreated({ groupId, name: 'Goa trip', emoji: '🏖️', kind: 'trip', currency: 'INR', creator: { memberId: 'm_neil', name: 'Neil', userId: neil.user.id, upiVpa: null }, at }),
    groupEvents.memberAdded({ memberId: 'm_rahul', name: 'Rahul', userId: null, upiVpa: 'rahul@okaxis', actor: 'm_neil', at }),
  )
  const shares = computeShares(300000, 'equal', [{ id: 'm_neil' }, { id: 'm_rahul' }])
  neilGroup.commit(
    groupEvents.expenseAdded({
      id: 'e_villa', description: 'Villa', amount: 300000, currency: 'INR', category: 'travel', spentAt: at, splitType: 'equal', note: null,
      payers: [{ memberId: 'm_neil', amount: 300000 }], shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: null })),
      merchantKey: null, sourceTxnId: null, actor: 'm_neil', at,
    }),
  )
  await new Promise((r) => setTimeout(r, 500))
  const pendingOffline = await leaderPending(neilGroup as never)
  assert(pendingOffline === 3, `3 events pending upstream while offline (got ${pendingOffline})`)
  await neilGroup.shutdownPromise()

  console.log('2. Online: Neil reopens with the real backend → pending events are pushed')
  neilGroup = await open(groupSchema, gStore, neil.token, neilDir, WS, 'neilphone')
  {
    const start = Date.now()
    while ((await leaderPending(neilGroup as never)) > 0) {
      if (Date.now() - start > 15_000) throw new Error('Neil never synced')
      await new Promise((r) => setTimeout(r, 100))
    }
    console.log(`  ✓ Neil pushed all pending events (${Date.now() - start}ms)`)
  }

  console.log('3. Rahul joins via invite code and syncs')
  const invite = await api<{ code: string }>(neil.token, `/groups/${groupId}/invite?name=Goa%20trip`)
  assert(/^[A-Z0-9]{6,}$/.test(invite.code), `invite code ${invite.code}`)
  const joined = await api<{ groupId: string }>(rahul.token, '/groups/join', { method: 'POST', body: JSON.stringify({ code: invite.code }) })
  assert(joined.groupId === groupId, 'join returns the group id')
  const rahulGroup = await open(groupSchema, gStore, rahul.token, tmp(), WS, 'rahulphone')
  await waitFor('Rahul sees the villa expense', () => rahulGroup.query(groupTables.expenses).length === 1)
  rahulGroup.commit(groupEvents.memberClaimed({ memberId: 'm_rahul', userId: rahul.user.id, name: 'Rahul S', upiVpa: 'rahul@okaxis', at: Date.now() }))

  console.log('4. Concurrent writes from both sides converge')
  rahulGroup.commit(
    groupEvents.expenseAdded({
      id: 'e_dinner', description: 'Dinner', amount: 120000, currency: 'INR', category: 'eating_out', spentAt: at, splitType: 'equal', note: null,
      payers: [{ memberId: 'm_rahul', amount: 120000 }], shares: [{ memberId: 'm_neil', amount: 60000, weight: null }, { memberId: 'm_rahul', amount: 60000, weight: null }],
      merchantKey: null, sourceTxnId: null, actor: 'm_rahul', at: Date.now(),
    }),
  )
  neilGroup.commit(groupEvents.settlementRecorded({ id: 's1', from: 'm_rahul', to: 'm_neil', amount: 50000, currency: 'INR', method: 'upi', note: null, settledAt: at, actor: 'm_neil', at: Date.now() }))
  await waitFor('both stores have 2 expenses + 1 settlement', () =>
    [neilGroup, rahulGroup].every((s) => s.query(groupTables.expenses).length === 2 && s.query(groupTables.settlements).length === 1),
  )
  await waitFor('claim visible to Neil', () => neilGroup.query(groupTables.members.where({ id: 'm_rahul' }).first())?.userId === rahul.user.id)
  const sum = (s: typeof neilGroup) => summarizeGroup(s.query(groupTables.expenses), s.query(groupTables.splits), s.query(groupTables.settlements), true, 'm_neil')
  const a = sum(neilGroup)
  const b = sum(rahulGroup as unknown as typeof neilGroup)
  assert(JSON.stringify(a.net) === JSON.stringify(b.net), `balances identical on both devices ${JSON.stringify(a.net)}`)
  // Villa: Rahul owes 1500; dinner: Neil owes 600; settled 500 → Rahul owes Neil 400
  assert(a.withMe.m_rahul === 40000, `Rahul owes Neil ₹400 (got ${a.withMe.m_rahul})`)

  console.log('5. Authorisation')
  const userStoreRes = await fetch(`${API}/?storeId=user-${neil.user.id}&transport=ws&payload=${encodeURIComponent(JSON.stringify({ authToken: rahul.token }))}`)
  assert(userStoreRes.status === 403, `Rahul cannot open Neil's user store (${userStoreRes.status})`)
  const strangerRes = await fetch(`${API}/?storeId=${gStore}&transport=ws&payload=${encodeURIComponent(JSON.stringify({ authToken: stranger.token }))}`)
  assert(strangerRes.status === 403, `stranger cannot open the group (${strangerRes.status})`)
  const noTokenRes = await fetch(`${API}/?storeId=${gStore}&transport=ws`)
  assert(noTokenRes.status === 401, `no token → 401 (${noTokenRes.status})`)

  console.log('6. Server rejects an expense whose totals do not add up')
  const badDir = tmp()
  const bad = await open(groupSchema, gStore, rahul.token, badDir, WS, 'rahulbad')
  await waitFor('bad client caught up', () => bad.query(groupTables.expenses).length === 2)
  bad.commit(
    groupEvents.expenseAdded({
      id: 'e_bad', description: 'Bad', amount: 1000, currency: 'INR', category: 'other', spentAt: at, splitType: 'exact', note: null,
      payers: [{ memberId: 'm_rahul', amount: 1000 }], shares: [{ memberId: 'm_neil', amount: 10, weight: null }],
      merchantKey: null, sourceTxnId: null, actor: 'm_rahul', at: Date.now(),
    }),
  )
  await new Promise((r) => setTimeout(r, 2500))
  assert(neilGroup.query(groupTables.expenses.where({ id: 'e_bad' })).length === 0, 'invalid expense never reaches other members')

  console.log('6b. Tampered clients are rejected by the server')
  const attack = async (label: string, token: string, clientId: string, commit: (s: Store<typeof groupSchema>) => void, unchanged: () => boolean) => {
    const st = await open(groupSchema, gStore, token, tmp(), WS, clientId)
    await waitFor(`${clientId} caught up`, () => st.query(groupTables.expenses).length >= 2)
    commit(st)
    await new Promise((r) => setTimeout(r, 2500))
    assert(unchanged(), label)
    await st.shutdownPromise().catch(() => {})
  }
  await attack(
    'Rahul cannot delete an expense while pretending to be Neil',
    rahul.token,
    'forger',
    (st) => st.commit(groupEvents.expenseDeleted({ id: 'e_villa', actor: 'm_neil', at: Date.now() })),
    () => neilGroup.query(groupTables.expenses.where({ id: 'e_villa' }).first())?.deletedAt === null,
  )
  await attack(
    "Rahul cannot change Neil's UPI ID",
    rahul.token,
    'vpaswap',
    (st) => st.commit(groupEvents.memberUpdated({ memberId: 'm_neil', upiVpa: 'rahul@okaxis', actor: 'm_rahul', at: Date.now() })),
    () => neilGroup.query(groupTables.members.where({ id: 'm_neil' }).first())?.upiVpa === null,
  )
  const malloryJoin = await api<{ groupId?: string }>(stranger.token, '/groups/join', { method: 'POST', body: JSON.stringify({ code: invite.code }) })
  assert(malloryJoin.groupId === groupId, 'Mallory joins with the invite code')
  await attack(
    "Mallory cannot take over Rahul's (already claimed) member",
    stranger.token,
    'slotthief',
    (st) => st.commit(groupEvents.memberClaimed({ memberId: 'm_rahul', userId: stranger.user.id, name: 'Rahul', upiVpa: 'mallory@ybl', at: Date.now() })),
    () => neilGroup.query(groupTables.members.where({ id: 'm_rahul' }).first())?.userId === rahul.user.id,
  )
  await attack(
    "Mallory cannot add a member bound to Neil's account",
    stranger.token,
    'binder',
    (st) => st.commit(groupEvents.memberAdded({ memberId: 'm_fake', name: 'Neil 2', userId: neil.user.id, upiVpa: 'mallory@ybl', actor: 'm_fake', at: Date.now() })),
    () => neilGroup.query(groupTables.members.where({ id: 'm_fake' })).length === 0,
  )

  {
    const st = await open(groupSchema, gStore, stranger.token, tmp(), WS, 'mallorylegit')
    await waitFor('Mallory caught up', () => st.query(groupTables.expenses).length >= 2)
    st.commit(groupEvents.memberAdded({ memberId: 'm_mallory', name: 'Mallory', userId: stranger.user.id, upiVpa: null, actor: 'm_mallory', at: Date.now() }))
    await waitFor('…but can join as a new member of her own', () => neilGroup.query(groupTables.members.where({ id: 'm_mallory' })).length === 1)
    await st.shutdownPromise().catch(() => {})
  }

  console.log('7. User store: inbox → TxnImported is idempotent across devices')
  await api(neil.token, '/dev/ingest', {
    method: 'POST',
    body: JSON.stringify({ from: 'alerts@axisbank.com', subject: 'Transaction alert', text: 'Thank you for using your Axis Bank Credit Card XX9012 for INR 2,340.00 at ZOMATO on 04-12-2026 20:11:45 IST.', notify: false }),
  })
  const inbox = await api<{ items: { id: string }[] & Record<string, unknown>[] }>(neil.token, '/inbox')
  assert(inbox.items.length >= 1, `inbox has ${inbox.items.length} item(s)`)
  const u1 = await open(userSchema, `user-${neil.user.id}`, neil.token, tmp(), WS, 'neilphone')
  const u2 = await open(userSchema, `user-${neil.user.id}`, neil.token, tmp(), WS, 'neilipad')
  for (const s of [u1, u2]) for (const item of inbox.items) s.commit(userEvents.txnImported({ ...(item as never), at: Date.now() }))
  await waitFor('one transaction per inbox item on each device', () => u1.query(userTables.transactions).length === inbox.items.length && u2.query(userTables.transactions).length === inbox.items.length)

  console.log('8. Removing a member revokes their access')
  neilGroup.commit(groupEvents.memberRemoved({ memberId: 'm_rahul', actor: 'm_neil', at: Date.now() }))
  const openAs = (token: string) => fetch(`${API}/?storeId=${gStore}&transport=ws&payload=${encodeURIComponent(JSON.stringify({ authToken: token }))}`).then((r) => r.status)
  {
    const start = Date.now()
    let status = await openAs(rahul.token)
    while (status !== 403 && Date.now() - start < 15_000) {
      await new Promise((r) => setTimeout(r, 200))
      status = await openAs(rahul.token)
    }
    assert(status === 403, `Rahul can no longer open the group (${status}, ${Date.now() - start}ms)`)
  }
  assert((await openAs(neil.token)) === 426, 'Neil still can (426 = authorised, needs a WebSocket upgrade)')

  await Promise.all([neilGroup, rahulGroup, bad, u1, u2].map((s) => s.shutdownPromise().catch(() => {})))
  console.log('\nALL SYNC CHECKS PASSED ✅')
}

main()
  .catch((e) => {
    console.error('\n❌', e)
    process.exitCode = 1
  })
  .finally(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
    setTimeout(() => process.exit(process.exitCode ?? 0), 200)
  })
