import { makeAdapter } from '@livestore/adapter-node'
import { createStorePromise } from '@livestore/livestore'
import { computeShares } from '@splitter/core'
import { afterAll, describe, expect, it } from 'vitest'

import { groupEvents, groupSchema, groupTables, summarizeGroup, userEvents, userSchema, userTables } from '../src/index.ts'

const stores: { shutdownPromise: () => Promise<void> }[] = []
afterAll(async () => {
  await Promise.all(stores.map((s) => s.shutdownPromise()))
})

describe('group store', () => {
  it('materializes expenses and computes balances', async () => {
    const store = await createStorePromise({ adapter: makeAdapter({ storage: { type: 'in-memory' } }), schema: groupSchema, storeId: 'group-test1', logLevel: 'None' })
    stores.push(store)
    const at = Date.now()
    store.commit(
      groupEvents.groupCreated({ groupId: 'g1', name: 'Flat', emoji: '🏠', kind: 'home', currency: 'INR', creator: { memberId: 'A', name: 'Neil', userId: 'u1', upiVpa: null }, at }),
      groupEvents.memberAdded({ memberId: 'B', name: 'Rahul', userId: null, upiVpa: 'rahul@okaxis', actor: 'A', at }),
      groupEvents.memberAdded({ memberId: 'C', name: 'Priya', userId: null, upiVpa: null, actor: 'A', at }),
    )
    const shares = computeShares(90000, 'equal', [{ id: 'A' }, { id: 'B' }, { id: 'C' }])
    store.commit(
      groupEvents.expenseAdded({
        id: 'e1', description: 'Groceries', amount: 90000, currency: 'INR', category: 'groceries', spentAt: at, splitType: 'equal', note: null,
        payers: [{ memberId: 'A', amount: 90000 }], shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: null })),
        merchantKey: 'BLINKIT', sourceTxnId: 'txn1', actor: 'A', at,
      }),
    )
    store.commit(groupEvents.settlementRecorded({ id: 's1', from: 'B', to: 'A', amount: 30000, currency: 'INR', method: 'upi', note: null, settledAt: at, actor: 'B', at }))

    const sum = summarizeGroup(store.query(groupTables.expenses), store.query(groupTables.splits), store.query(groupTables.settlements), true, 'A')
    expect(sum.net).toEqual({ A: 30000, B: 0, C: -30000 })
    expect(sum.withMe).toEqual({ C: 30000 })
    expect(store.query(groupTables.activity).length).toBe(5)

    // update replaces splits, delete removes from balances
    store.commit(
      groupEvents.expenseUpdated({
        id: 'e1', description: 'Groceries', amount: 60000, currency: 'INR', category: 'groceries', spentAt: at, splitType: 'equal', note: null,
        payers: [{ memberId: 'A', amount: 60000 }], shares: [{ memberId: 'A', amount: 30000, weight: null }, { memberId: 'C', amount: 30000, weight: null }],
        merchantKey: null, sourceTxnId: null, actor: 'A', at: at + 1,
      }),
    )
    expect(store.query(groupTables.splits.where({ expenseId: 'e1' })).length).toBe(3)
    store.commit(groupEvents.expenseDeleted({ id: 'e1', actor: 'A', at: at + 2 }))
    const after = summarizeGroup(store.query(groupTables.expenses), store.query(groupTables.splits), store.query(groupTables.settlements), true, 'A')
    expect(after.net).toEqual({ A: -30000, B: 30000 })
  })
})

describe('user store', () => {
  it('imports transactions idempotently and applies rules', async () => {
    const store = await createStorePromise({ adapter: makeAdapter({ storage: { type: 'in-memory' } }), schema: userSchema, storeId: 'user-test1', logLevel: 'None' })
    stores.push(store)
    const base = { source: 'gmail', amount: 184000, currency: 'INR', direction: 'debit' as const, merchant: 'Swiggy', merchantKey: 'SWIGGY', vpa: null, isP2P: false, category: 'food_delivery', accountLabel: 'HDFC Card ••4521', channel: 'card', occurredAt: 1, note: null, at: 1 }
    store.commit(userEvents.ruleSet({ merchantKey: 'SWIGGY', category: 'eating_out', at: 1 }))
    store.commit(userEvents.txnImported({ id: 't1', ...base }), userEvents.txnImported({ id: 't1', ...base, amount: 1 }))
    const rows = store.query(userTables.transactions)
    expect(rows.length).toBe(1)
    expect(rows[0]).toMatchObject({ amount: 184000, category: 'eating_out', status: 'new' })
    store.commit(userEvents.txnSplit({ id: 't1', groupId: 'g1', expenseId: 'e1', myShare: 46000, at: 2 }))
    expect(store.query(userTables.transactions.where({ id: 't1' }).first())).toMatchObject({ status: 'split', myShare: 46000 })
    store.commit(userEvents.txnStatusSet({ id: 't1', status: 'personal', at: 3 }))
    expect(store.query(userTables.transactions.where({ id: 't1' }).first())).toMatchObject({ status: 'personal', myShare: null })
  })
})
