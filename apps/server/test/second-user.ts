/**
 * Acts as a second person ("Rahul") against the local server, for manual multi-device testing:
 *   node --experimental-strip-types apps/server/test/second-user.ts <INVITE_CODE> [watchSeconds]
 * Joins via invite code, claims the "Rahul" placeholder, adds an expense, then prints
 * expenses as they sync in (so you can add one on the phone and watch it arrive).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { makeAdapter } from '@livestore/adapter-node'
import { createStorePromise } from '@livestore/livestore'
import { makeWsSync } from '@livestore/sync-cf/client'
import { computeShares, formatMoney } from '@splitter/core'
import { groupEvents, groupSchema, groupTables, newId, summarizeGroup, SyncPayload } from '@splitter/schema'

const API = process.env.API ?? 'http://127.0.0.1:8791'
const [code, watch = '45'] = process.argv.slice(2)
if (!code) throw new Error('usage: second-user.ts <INVITE_CODE> [watchSeconds]')

const post = async <T>(path: string, body: unknown, token?: string) =>
  (await (await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json()) as T

const { token, user } = await post<{ token: string; user: { id: string } }>('/auth/signup', { name: 'Rahul', upiVpa: 'rahul@okaxis' })
const { groupId } = await post<{ groupId: string }>('/groups/join', { code }, token)
console.log('joined group', groupId)

const store = await createStorePromise({
  adapter: makeAdapter({ storage: { type: 'fs', baseDirectory: mkdtempSync(join(tmpdir(), 'rahul-')) }, sync: { backend: makeWsSync({ url: API.replace(/^http/, 'ws') }) } }),
  schema: groupSchema,
  storeId: `group-${groupId}`,
  syncPayloadSchema: SyncPayload,
  syncPayload: { authToken: token },
  logLevel: 'None',
})

const start = Date.now()
while (!store.query(groupTables.info.first()) && Date.now() - start < 10_000) await new Promise((r) => setTimeout(r, 100))
const members = store.query(groupTables.members.where({ removedAt: null }))
const me = members.find((m) => m.name === 'Rahul' && !m.userId)
if (!me) throw new Error('no unclaimed Rahul member')
store.commit(groupEvents.memberClaimed({ memberId: me.id, userId: user.id, name: 'Rahul', upiVpa: 'rahul@okaxis', at: Date.now() }))
console.log('claimed member', me.id)

const amount = 300000
const shares = computeShares(amount, 'equal', members.map((m) => ({ id: m.id })))
store.commit(
  groupEvents.expenseAdded({
    id: newId(16), description: 'Electricity bill', amount, currency: 'INR', category: 'bills', spentAt: Date.now(), splitType: 'equal', note: null,
    payers: [{ memberId: me.id, amount }], shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: null })),
    merchantKey: 'ELECTRICITY BILL', sourceTxnId: null, actor: me.id, at: Date.now(),
  }),
)
console.log('added Electricity bill ₹3,000 paid by Rahul')

let last = ''
const until = Date.now() + Number(watch) * 1000
while (Date.now() < until) {
  const expenses = store.query(groupTables.expenses.where({ deletedAt: null }))
  const s = summarizeGroup(expenses, store.query(groupTables.splits), store.query(groupTables.settlements), true, me.id)
  const line = `${expenses.length} expenses [${expenses.map((e) => `${e.description} ${formatMoney(e.amount)}`).join(', ')}] · Rahul net ${formatMoney(s.myNet)}`
  if (line !== last) console.log(new Date().toISOString().slice(11, 19), line)
  last = line
  await new Promise((r) => setTimeout(r, 500))
}
await store.shutdownPromise()
process.exit(0)
