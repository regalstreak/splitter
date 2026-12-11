import { summarizeGroup } from '../src/ledger.ts'
import { describe, expect, it } from 'vitest'

import { applyGroup, Doc, groupData, groupEvents as g, userData, userEvents as u, applyUser } from '../src/index.ts'

const run = (cmds: { name: string; args: any }[], kind: 'group' | 'user' = 'group') => {
  const d = new Doc()
  for (const c of cmds) (kind === 'group' ? applyGroup : applyUser)(d, c.name, c.args)
  d.commit()
  return d
}

const at = 1_700_000_000_000
const created = g.groupCreated({ groupId: 'G1', name: 'Goa', emoji: '🏖️', kind: 'trip', currency: 'INR', creator: { memberId: 'm1', name: 'Neil', userId: 'u1', upiVpa: null }, at })
const exp = (id: string, amount: number, payer: string, sharers: string[]) =>
  g.expenseAdded({
    id, description: id, amount, currency: 'INR', category: 'food', spentAt: at, splitType: 'equal', note: null, merchantKey: null, sourceTxnId: null, actor: payer, at,
    payers: [{ memberId: payer, amount }], shares: sharers.map((m, i) => ({ memberId: m, amount: amount / sharers.length + (i === 0 ? amount % sharers.length : 0), weight: null })),
  })

describe('group rules', () => {
  it('builds balances from commands', () => {
    const d = run([created, g.memberAdded({ memberId: 'm2', name: 'Kunal', userId: null, upiVpa: null, actor: 'm1', at }), exp('e1', 1000, 'm1', ['m1', 'm2']), exp('e2', 400, 'm2', ['m1', 'm2'])])
    const x = groupData(d)
    expect(x.members.map((m) => m.name)).toEqual(['Neil', 'Kunal'])
    expect(x.splits).toHaveLength(6)
    expect(summarizeGroup(x.expenses, x.splits, x.settlements, true, 'm1').myNet).toBe(300)
  })

  it('edits, deletes and claims', () => {
    const d = run([
      created,
      g.memberAdded({ memberId: 'm2', name: 'Kunal', userId: null, upiVpa: null, actor: 'm1', at }),
      exp('e1', 1000, 'm1', ['m1', 'm2']),
      { ...exp('e1', 2000, 'm1', ['m1', 'm2']), name: 'v1.ExpenseUpdated' },
      exp('e2', 500, 'm1', ['m1', 'm2']),
      g.expenseDeleted({ id: 'e2', actor: 'm1', at }),
      g.memberClaimed({ memberId: 'm2', userId: 'u2', name: 'Kunal S', upiVpa: null, at }),
    ])
    const x = groupData(d)
    expect(x.expenses.find((e) => e.id === 'e1')!.amount).toBe(2000)
    expect(x.expenses.find((e) => e.id === 'e2')!.deletedAt).toBe(at)
    expect(x.members[1]).toMatchObject({ userId: 'u2', name: 'Kunal S' })
    expect(summarizeGroup(x.expenses, x.splits, x.settlements, true, 'm1').myNet).toBe(1000)
  })

  it('leaves the base untouched until commit', () => {
    const d = run([created])
    const f = d.fork()
    applyGroup(f, 'v1.MemberRemoved', { memberId: 'm1', actor: 'm1', at })
    expect(groupData(d).members[0]!.removedAt).toBeNull()
    expect(groupData(f).members[0]!.removedAt).toBe(at)
    expect(f.changes().map((c) => c.tbl).sort()).toEqual(['activity', 'members'])
  })
})

describe('user rules', () => {
  const txn = u.txnImported({ id: 't1', source: 'forward', amount: 500, currency: 'INR', direction: 'debit', merchant: 'Swiggy', merchantKey: 'SWIGGY', vpa: null, isP2P: false, category: 'food', accountLabel: 'HDFC', channel: 'upi', occurredAt: at, note: null, at })
  it('imports once, applies rules, splits and budgets', () => {
    const d = run([u.ruleSet({ merchantKey: 'SWIGGY', category: 'eating_out', at }), txn, { ...txn, args: { ...txn.args, amount: 999 } }, u.txnSplit({ id: 't1', groupId: 'G1', expenseId: 'e1', myShare: 250, at }), u.budgetSet({ category: 'food', amount: 100, at }), u.budgetSet({ category: 'fuel', amount: 50, at }), u.budgetRemoved({ category: 'fuel' })], 'user')
    const x = userData(d)
    expect(x.transactions[0]).toMatchObject({ amount: 500, category: 'eating_out', status: 'split', myShare: 250 })
    expect(x.budgets.map((b) => b.category)).toEqual(['food'])
  })
})
