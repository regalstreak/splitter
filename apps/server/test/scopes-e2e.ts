/**
 * End-to-end checks of the data API (/v2/commands, /v2/sync) against a running local server
 * (`pnpm --filter @splitter/server dev`, DEV_MODE so test accounts can be created).
 *   node --experimental-strip-types apps/server/test/scopes-e2e.ts
 */
import { groupEvents as g, newId, userEvents as u } from '@splitter/schema'

const S = process.env.SERVER ?? 'http://127.0.0.1:8791'
let failures = 0
const ok = (cond: unknown, msg: string) => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`)
  if (!cond) failures++
}

const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${S}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cf-connecting-ip': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as any }
}

const signup = async (name: string) => {
  const res = await fetch(`${S}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  const j = (await res.json()) as { token: string; user: { id: string } }
  return { token: j.token, id: j.user.id }
}

const send = (token: string, scope: string, cmds: { name: string; args: unknown }[], ids?: string[]) =>
  call(token, 'POST', '/v2/commands', { scope, commands: cmds.map((c, i) => ({ id: ids?.[i] ?? newId(20), ...c })) })

/** Client-style cache: apply sync deltas. */
const makeClient = (token: string) => {
  const scopes: Record<string, { version: number; rows: Map<string, any> }> = {}
  return {
    scopes,
    async sync(...wanted: string[]) {
      const q = wanted.map((s) => `${s}.${scopes[s]?.version ?? 0}`).join(',')
      const r = await call(token, 'GET', `/v2/sync?s=${encodeURIComponent(q)}`)
      let rowsReceived = 0
      for (const [scope, x] of Object.entries(r.json.scopes ?? {}) as [string, any][]) {
        if (x.denied) {
          scopes[scope] = { version: -1, rows: new Map() }
          continue
        }
        const cur = scopes[scope] ?? { version: 0, rows: new Map() }
        for (const row of x.rows ?? []) {
          rowsReceived++
          if (row.data === null) cur.rows.delete(`${row.tbl}/${row.id}`)
          else cur.rows.set(`${row.tbl}/${row.id}`, row.data)
        }
        cur.version = x.version
        scopes[scope] = cur
      }
      return { status: r.status, rowsReceived, json: r.json }
    },
    all(scope: string, tbl: string) {
      return [...(scopes[scope]?.rows ?? new Map()).entries()].filter(([k]) => k.startsWith(`${tbl}/`)).map(([, v]) => v)
    },
  }
}

const at = () => Date.now()
const expense = (id: string, actor: string, amount: number, sharers: string[], description = id) =>
  g.expenseAdded({
    id,
    description,
    amount,
    currency: 'INR',
    category: 'food',
    spentAt: at(),
    splitType: 'equal',
    note: null,
    merchantKey: null,
    sourceTxnId: null,
    actor,
    at: at(),
    payers: [{ memberId: actor, amount }],
    shares: sharers.map((m, i) => ({ memberId: m, amount: Math.floor(amount / sharers.length) + (i === 0 ? amount % sharers.length : 0), weight: null })),
  })

const main = async () => {
  const neil = await signup('Neil')
  const kunal = await signup('Kunal')
  const stranger = await signup('Mallory')
  const groupId = newId(16)
  const scope = `g:${groupId}`
  const N = 'mNeil' + newId(5)
  const K = 'mKunal' + newId(4)

  console.log('1. Create a group with commands')
  const created = await send(neil.token, scope, [
    g.groupCreated({ groupId, name: 'Echoes', emoji: '🌊', kind: 'trip', currency: 'INR', creator: { memberId: N, name: 'Neil', userId: neil.id, upiVpa: null }, at: at() }),
    g.memberAdded({ memberId: K, name: 'Kunal', userId: null, upiVpa: null, actor: N, at: at() }),
    expense('resort', N, 3262700, [N, K]),
  ])
  ok(created.status === 200 && created.json.results.every((r: any) => r.ok), `accepted (${created.status})`)
  ok(created.json.version === 1, `one version for the batch (v${created.json.version})`)

  const neilC = makeClient(neil.token)
  await neilC.sync(scope)
  ok(neilC.all(scope, 'expenses').length === 1 && neilC.all(scope, 'members').length === 2, 'Neil syncs the group back')

  console.log('2. Kunal joins and claims his member')
  const inv = await call(neil.token, 'GET', `/groups/${groupId}/invite`)
  const join = await call(kunal.token, 'POST', '/groups/join', { code: inv.json.code })
  ok(join.json.groupId === groupId, 'join via invite code')
  const claim = await send(kunal.token, scope, [g.memberClaimed({ memberId: K, userId: kunal.id, name: 'Kunal Sharma', upiVpa: null, at: at() })])
  ok(claim.json.results[0].ok, 'claim accepted')
  const kunalC = makeClient(kunal.token)
  await kunalC.sync(scope)
  ok(kunalC.all(scope, 'members').find((m: any) => m.id === K)?.userId === kunal.id, 'Kunal sees himself claimed')

  console.log('3. Both add expenses at the same moment (the bug that broke LiveStore sync)')
  const burst = await Promise.all([
    ...Array.from({ length: 8 }, (_, i) => send(neil.token, scope, [expense(`n${i}`, N, 1000 + i, [N, K])])),
    ...Array.from({ length: 8 }, (_, i) => send(kunal.token, scope, [expense(`k${i}`, K, 2000 + i, [N, K])])),
  ])
  ok(burst.every((r) => r.status === 200 && r.json.results[0].ok), `all 16 concurrent writes accepted (${burst.map((r) => r.status).join(',')})`)
  const versions = burst.map((r) => r.json.version).sort((a, b) => a - b)
  ok(new Set(versions).size === 16, `each write got its own version (${versions[0]}…${versions[15]})`)
  await neilC.sync(scope)
  await kunalC.sync(scope)
  ok(neilC.all(scope, 'expenses').length === 17 && kunalC.all(scope, 'expenses').length === 17, `both see all 17 expenses (${neilC.all(scope, 'expenses').length}, ${kunalC.all(scope, 'expenses').length})`)

  console.log('4. A bad command is rejected on its own; the rest of the batch goes through')
  const mixed = await send(kunal.token, scope, [expense('forged', N, 500, [N, K]), expense('fine', K, 700, [N, K])])
  ok(mixed.json.results[0].ok === false && /own member/.test(mixed.json.results[0].error), `forged actor refused: "${mixed.json.results[0].error}"`)
  ok(mixed.json.results[1].ok === true, 'the next command still applied')

  console.log('5. Re-sending the same command id is a no-op')
  const id = newId(20)
  const first = await send(neil.token, scope, [expense('once', N, 900, [N, K])], [id])
  const again = await send(neil.token, scope, [expense('once', N, 99999, [N, K])], [id])
  ok(again.json.results[0].ok && again.json.version === first.json.version, `same version after retry (v${first.json.version} → v${again.json.version})`)

  console.log('6. Sync sends only what changed')
  await neilC.sync(scope)
  const before = neilC.scopes[scope]!.version
  await send(kunal.token, scope, [g.expenseDeleted({ id: 'n0', actor: K, at: at() })])
  const delta = await neilC.sync(scope)
  ok(delta.rowsReceived <= 4, `delta after one delete: ${delta.rowsReceived} rows (since v${before})`)
  ok(neilC.all(scope, 'expenses').find((e: any) => e.id === 'n0')?.deletedAt, 'delete visible to Neil')
  const idle = await neilC.sync(scope)
  ok(idle.rowsReceived === 0, 'nothing new → no rows')

  console.log('7. Access')
  const mal = makeClient(stranger.token)
  const peek = await mal.sync(scope)
  ok(peek.json.scopes[scope].denied === true, 'stranger cannot read the group')
  const poke = await send(stranger.token, scope, [expense('evil', N, 1, [N])])
  ok(poke.status === 403, `stranger cannot write (${poke.status})`)
  const other = await send(kunal.token, `u:${neil.id}`, [u.budgetSet({ category: 'food', amount: 1, at: at() })])
  ok(other.status === 403, `nobody writes someone else's private data (${other.status})`)

  console.log('8. Private data')
  const t = u.txnImported({ id: 'mail_x', source: 'forward', amount: 50000, currency: 'INR', direction: 'debit', merchant: 'Swiggy', merchantKey: 'SWIGGY', vpa: null, isP2P: false, category: 'food', accountLabel: 'HDFC', channel: 'upi', occurredAt: at(), note: null, at: at() })
  await send(neil.token, `u:${neil.id}`, [t, u.txnStatusSet({ id: 'mail_x', status: 'personal', at: at() })])
  await send(neil.token, `u:${neil.id}`, [t]) // imported again from another device
  await neilC.sync(`u:${neil.id}`)
  const txns = neilC.all(`u:${neil.id}`, 'transactions')
  ok(txns.length === 1 && txns[0].status === 'personal', 'import is idempotent and keeps later changes')

  console.log('9. Removing a member revokes access')
  await send(neil.token, scope, [g.memberRemoved({ memberId: K, actor: N, at: at() })])
  const after = await send(kunal.token, scope, [expense('late', K, 100, [K])])
  ok(after.status === 403, `removed member can't write (${after.status})`)
  const kPeek = await kunalC.sync(scope)
  ok(kPeek.json.scopes[scope].denied === true, "removed member can't read")

  console.log(failures ? `\n${failures} FAILED ❌` : '\nALL DATA API CHECKS PASSED ✅')
  process.exit(failures ? 1 : 0)
}

main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
