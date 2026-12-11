import { describe, expect, it } from 'vitest'

import { applyGroup, Doc, groupData, ledgerFrom, needsOf, summarizeGroup, summarizeLedger, type Ledger } from '../src/index.ts'

/** Deterministic pseudo-random numbers. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}

const members = ['m0', 'm1', 'm2', 'm3', 'm4']

const randomExpense = (r: () => number, id: string, at: number) => {
  const amount = 1 + Math.floor(r() * 500000)
  const pick = members.filter(() => r() < 0.6)
  const parts = pick.length ? pick : ['m1']
  // shares that add up exactly
  const shares = parts.map((m, i) => ({ memberId: m, amount: i < parts.length - 1 ? Math.floor(amount / parts.length) : amount - Math.floor(amount / parts.length) * (parts.length - 1), weight: null }))
  const payerIds = r() < 0.7 ? [members[Math.floor(r() * members.length)]!] : members.slice(0, 2 + Math.floor(r() * 3))
  const payers = payerIds.map((m, i) => ({ memberId: m, amount: i < payerIds.length - 1 ? Math.floor(amount / payerIds.length) : amount - Math.floor(amount / payerIds.length) * (payerIds.length - 1) }))
  return { id, description: 'x', amount, currency: 'INR', category: 'food', spentAt: at, splitType: 'exact', note: null, payers, shares, merchantKey: null, sourceTxnId: null, actor: 'm0', at }
}

describe('running balances', () => {
  for (const simplify of [true, false]) {
    it(`match a full recompute after 3000 random changes (simplify=${simplify})`, () => {
      const r = rng(simplify ? 7 : 11)
      const d = new Doc()
      applyGroup(d, 'v1.GroupCreated', { groupId: 'g', name: 'G', emoji: '', kind: 'home', currency: 'INR', creator: { memberId: 'm0', name: 'A', userId: 'u', upiVpa: null }, at: 1 })
      const expenses: string[] = []
      const settlements: string[] = []
      for (let i = 0; i < 3000; i++) {
        const x = r()
        const at = 1000 + i
        if (x < 0.45 || expenses.length === 0) {
          const id = `e${i}`
          expenses.push(id)
          applyGroup(d, 'v1.ExpenseAdded', randomExpense(r, id, at))
        } else if (x < 0.65) applyGroup(d, 'v1.ExpenseUpdated', randomExpense(r, expenses[Math.floor(r() * expenses.length)]!, at))
        else if (x < 0.75) applyGroup(d, 'v1.ExpenseDeleted', { id: expenses[Math.floor(r() * expenses.length)]!, actor: 'm0', at })
        else if (x < 0.9) {
          const id = `s${i}`
          settlements.push(id)
          const from = members[Math.floor(r() * 5)]!
          const to = members.find((m) => m !== from)!
          applyGroup(d, 'v1.SettlementRecorded', { id, from, to, amount: 1 + Math.floor(r() * 9000), currency: 'INR', method: 'upi', note: null, settledAt: at, actor: from, at })
        } else if (settlements.length) applyGroup(d, 'v1.SettlementDeleted', { id: settlements[Math.floor(r() * settlements.length)]!, actor: 'm0', at })
        // updating a deleted expense must not bring it back into the balances
        if (i % 500 === 0) applyGroup(d, 'v1.ExpenseUpdated', randomExpense(r, 'missing', at))
      }
      d.commit()
      const g = groupData(d)
      const full = summarizeGroup(g.expenses, g.splits, g.settlements, simplify, 'm2')
      const L = d.get<Ledger>('ledger', 'sum')!
      const fast = summarizeLedger(L, simplify, 'm2')
      expect(fast).toEqual(full)
      expect(L.count).toBe(g.expenses.filter((e) => e.deletedAt === null).length)
      // a backfill from the rows gives the same totals
      const rebuilt = ledgerFrom(g.expenses, g.settlements, L.lastAt)
      expect(summarizeLedger(rebuilt, simplify, 'm2')).toEqual(full)
      expect(rebuilt.lastAt).toBe(L.lastAt)
      expect(L.lastAt).toBe(1000 + 2999)
    })
  }

  it('apply only needs the touched rows (plus small tables)', () => {
    const d = new Doc()
    applyGroup(d, 'v1.GroupCreated', { groupId: 'g', name: 'G', emoji: '', kind: 'home', currency: 'INR', creator: { memberId: 'm0', name: 'A', userId: 'u', upiVpa: null }, at: 1 })
    for (let i = 0; i < 50; i++) applyGroup(d, 'v1.ExpenseAdded', randomExpense(rng(i), `e${i}`, 10 + i))
    d.commit()
    // a fresh doc with only small tables + the needed expense behaves the same
    const cmd = { name: 'v1.ExpenseDeleted', args: { id: 'e7', actor: 'm0', at: 99 } }
    const need = needsOf('group', [cmd])
    expect(need.keys).toEqual([{ tbl: 'expenses', id: 'e7' }])
    const partial = new Doc(
      new Map([
        ['info', new Map(d.base.get('info'))],
        ['members', new Map(d.base.get('members'))],
        ['ledger', new Map(d.base.get('ledger'))],
        ['expenses', new Map([['e7', d.get('expenses', 'e7')!]])],
      ]),
    )
    applyGroup(partial, cmd.name, cmd.args)
    applyGroup(d, cmd.name, cmd.args)
    expect(partial.get('ledger', 'sum')).toEqual(d.get('ledger', 'sum'))
  })

  it('user commands name the transaction and merchant they read', () => {
    expect(needsOf('user', [{ name: 'v1.TxnEdited', args: { id: 't1' } }, { name: 'v1.RuleSet', args: { merchantKey: 'swiggy' } }])).toEqual({
      keys: [{ tbl: 'transactions', id: 't1' }],
      merchants: ['swiggy'],
    })
  })
})
