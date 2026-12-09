import { queryDb } from '@livestore/livestore'
import { categoryOf, isSpendCategory } from '@splitter/core'
import { userTables, type Txn } from '@splitter/schema'
import { useMemo } from 'react'

import { monthRange } from './dates.ts'
import { timed } from './perf.ts'
import { useHub, type GroupSummary, type MyShare } from './hub.tsx'
import { useUserStore } from './stores.ts'

export const allTxns$ = queryDb(userTables.transactions.where({ deletedAt: null }).orderBy('occurredAt', 'desc'), { label: 'allTxns' })
export const budgets$ = queryDb(userTables.budgets, { label: 'budgets' })
export const profile$ = queryDb(userTables.profile.where({ id: 'me' }).first(), { label: 'profile' })

/**
 * One row of the money feed. Either a bank / manual transaction, or my share of a group bill.
 * A bank transaction that was split shows up once, as its group share, so nothing is doubled.
 */
export type FeedItem = {
  key: string
  kind: 'txn' | 'share'
  title: string
  category: string
  /** what the row shows: the transaction amount, or my share of a group bill */
  amount: number
  currency: string
  at: number
  credit: boolean
  /** counts towards "you spent" */
  counts: boolean
  txn?: Txn
  share?: MyShare & { groupName: string; payerNames: string[] }
}

/** A bank debit nobody has split yet: offers swipe-to-split. */
export const canSplit = (t: Txn) => (t.status === 'new' || t.status === 'personal') && t.direction === 'debit' && isSpendCategory(t.category)

const countsAsSpend = (t: Txn) =>
  t.direction === 'debit' && isSpendCategory(t.category) && t.status !== 'ignored' && t.status !== 'settlement'

export const buildFeed = (txns: readonly Txn[], groups: Record<string, GroupSummary>): FeedItem[] => {
  const items: FeedItem[] = []
  const loaded = new Set(Object.keys(groups))
  for (const t of txns) {
    if (t.status === 'split' && t.groupId && loaded.has(t.groupId) && t.expenseId) continue // shown as the group share
    const splitElsewhere = t.status === 'split'
    items.push({
      key: `t:${t.id}`,
      kind: 'txn',
      title: t.merchant,
      category: t.category,
      amount: splitElsewhere && t.myShare !== null ? t.myShare : t.amount,
      currency: t.currency,
      at: t.occurredAt,
      credit: t.direction === 'credit',
      counts: countsAsSpend(t),
      txn: t,
    })
  }
  for (const g of Object.values(groups)) {
    const nameOf = (id: string) => (id === g.myMemberId ? 'You' : (g.members.find((m) => m.id === id)?.name ?? 'Someone'))
    for (const s of g.myShares) {
      if (s.share <= 0) continue
      items.push({
        key: `s:${g.id}:${s.expenseId}`,
        kind: 'share',
        title: s.description,
        category: s.category,
        amount: s.share,
        currency: s.currency,
        at: s.spentAt,
        credit: false,
        counts: isSpendCategory(s.category),
        share: { ...s, groupName: g.name, payerNames: s.payers.map(nameOf) },
      })
    }
  }
  return items.sort((a, b) => b.at - a.at)
}

/** Everything, newest first. */
export const useFeed = () => {
  const userStore = useUserStore()
  const txns = userStore.useQuery(allTxns$)
  const groups = useHub((s) => s.groups)
  return useMemo(() => timed('buildFeed', () => buildFeed(txns, groups)), [txns, groups])
}

/**
 * "My spend" for a month: personal bank transactions + my share of every group expense
 * (whoever paid). Split bank transactions are counted through their group expense, so nothing
 * is double counted. Settle-ups, card bill payments, investments and income are excluded.
 */
export const useMonthSpend = (month: string, currency = 'INR') => {
  const feed = useFeed()
  return useMemo(() => timed('monthSpend', () => {
    const { start, end, days } = monthRange(month)
    const items = feed.filter((i) => i.counts && i.currency === currency && i.at >= start && i.at < end)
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
  }), [feed, month, currency])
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
