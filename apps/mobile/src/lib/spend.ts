import { queryDb } from '@livestore/livestore'
import { categoryOf, isSpendCategory } from '@splitter/core'
import { userTables, type Txn } from '@splitter/schema'
import { useMemo } from 'react'

import { monthRange } from './dates.ts'
import { useHub } from './hub.tsx'
import { useUserStore } from './stores.ts'

export const allTxns$ = queryDb(userTables.transactions.where({ deletedAt: null }).orderBy('occurredAt', 'desc'), { label: 'allTxns' })
export const reviewTxns$ = queryDb(userTables.transactions.where({ deletedAt: null, status: 'new' }).orderBy('occurredAt', 'desc'), { label: 'reviewTxns' })
export const budgets$ = queryDb(userTables.budgets, { label: 'budgets' })
export const profile$ = queryDb(userTables.profile.where({ id: 'me' }).first(), { label: 'profile' })

export type SpendItem = {
  key: string
  kind: 'txn' | 'share'
  title: string
  category: string
  amount: number // my share / my spend
  at: number
  txnId?: string
  groupId?: string
  expenseId?: string
}

/** Transactions that are waiting for a decision (split / personal). */
export const needsReview = (t: Txn) => t.status === 'new' && t.direction === 'debit' && isSpendCategory(t.category)

/**
 * "My spend" for a month: personal bank transactions + my share of every group expense
 * (whoever paid). Split bank transactions are counted through their group expense, so nothing
 * is double counted. Settle-ups, card bill payments, investments and income are excluded.
 */
export const useMonthSpend = (month: string, currency = 'INR') => {
  const userStore = useUserStore()
  const txns = userStore.useQuery(allTxns$)
  const groups = useHub((s) => s.groups)
  return useMemo(() => {
    const { start, end, days } = monthRange(month)
    const items: SpendItem[] = []
    const loadedGroups = new Set(Object.keys(groups))
    for (const t of txns) {
      if (t.occurredAt < start || t.occurredAt >= end || t.currency !== currency || t.direction !== 'debit') continue
      if (!isSpendCategory(t.category)) continue
      if (t.status === 'ignored' || t.status === 'settlement') continue
      if (t.status === 'split') {
        if (t.groupId && loadedGroups.has(t.groupId)) continue // counted via the group share
        if (t.myShare) items.push({ key: `t:${t.id}`, kind: 'txn', title: t.merchant, category: t.category, amount: t.myShare, at: t.occurredAt, txnId: t.id })
        continue
      }
      items.push({ key: `t:${t.id}`, kind: 'txn', title: t.merchant, category: t.category, amount: t.amount, at: t.occurredAt, txnId: t.id })
    }
    for (const g of Object.values(groups)) {
      for (const s of g.myShares) {
        if (s.spentAt < start || s.spentAt >= end || s.currency !== currency || s.share <= 0 || !isSpendCategory(s.category)) continue
        items.push({ key: `s:${g.id}:${s.expenseId}`, kind: 'share', title: s.description, category: s.category, amount: s.share, at: s.spentAt, groupId: g.id, expenseId: s.expenseId })
      }
    }
    items.sort((a, b) => b.at - a.at)
    const byCategory = new Map<string, number>()
    const byDay = Array.from({ length: days }, () => 0)
    const byMerchant = new Map<string, number>()
    let total = 0
    for (const i of items) {
      total += i.amount
      byCategory.set(i.category, (byCategory.get(i.category) ?? 0) + i.amount)
      const day = new Date(i.at).getDate() - 1
      byDay[day] = (byDay[day] ?? 0) + i.amount
      byMerchant.set(i.title, (byMerchant.get(i.title) ?? 0) + i.amount)
    }
    const categories = [...byCategory.entries()]
      .map(([id, amount]) => ({ ...categoryOf(id), amount }))
      .sort((a, b) => b.amount - a.amount)
    const merchants = [...byMerchant.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    return { total, items, categories, byDay, merchants }
  }, [txns, groups, month, currency])
}

/** Totals across all groups from my point of view. */
export const useBalanceTotals = () => {
  const groups = useHub((s) => s.groups)
  return useMemo(() => {
    let owed = 0
    let owe = 0
    for (const g of Object.values(groups)) {
      if (g.currency !== 'INR') continue
      for (const v of Object.values(g.withMe)) {
        if (v > 0) owed += v
        else owe += -v
      }
    }
    return { owed, owe, net: owed - owe }
  }, [groups])
}
