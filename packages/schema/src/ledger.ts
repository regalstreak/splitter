import { balancesWith, groupDebts, netBalances, type Debt, type LedgerExpense, type LedgerSettlement } from '@splitter/core'

import type { GroupExpense, GroupSettlement, GroupSplitRow } from './group.ts'

/** Turn group-store rows into the pure ledger shapes used by @splitter/core. */
export const toLedger = (
  expenses: readonly GroupExpense[],
  splits: readonly GroupSplitRow[],
  settlements: readonly GroupSettlement[],
): { expenses: LedgerExpense[]; settlements: LedgerSettlement[] } => {
  const live = new Map(expenses.filter((e) => e.deletedAt === null).map((e) => [e.id, { id: e.id, amount: e.amount, payers: [] as LedgerExpense['payers'], shares: [] as LedgerExpense['shares'] }]))
  for (const s of splits) {
    const e = live.get(s.expenseId)
    if (!e) continue
    ;(s.role === 'payer' ? e.payers : e.shares).push({ id: s.memberId, amount: s.amount })
  }
  return {
    expenses: [...live.values()],
    settlements: settlements.filter((s) => s.deletedAt === null).map((s) => ({ id: s.id, from: s.fromMember, to: s.toMember, amount: s.amount })),
  }
}

export type GroupBalanceSummary = {
  /** Net per member (positive = owed). */
  net: Record<string, number>
  /** Suggested transfers (simplified or pairwise depending on group setting). */
  debts: Debt[]
  /** From my perspective: memberId → amount (positive = they owe me). */
  withMe: Record<string, number>
  /** My net position in this group. */
  myNet: number
  /** Total spent in the group (all live expenses). */
  totalSpend: number
}

export const summarizeGroup = (
  expenses: readonly GroupExpense[],
  splits: readonly GroupSplitRow[],
  settlements: readonly GroupSettlement[],
  simplify: boolean,
  myMemberId: string | null,
): GroupBalanceSummary => {
  const ledger = toLedger(expenses, splits, settlements)
  const net = netBalances(ledger.expenses, ledger.settlements)
  const debts = groupDebts(ledger.expenses, ledger.settlements, simplify)
  const withMe = myMemberId ? balancesWith(debts, myMemberId) : new Map<string, number>()
  return {
    net: Object.fromEntries(net),
    debts,
    withMe: Object.fromEntries(withMe),
    myNet: myMemberId ? (net.get(myMemberId) ?? 0) : 0,
    totalSpend: ledger.expenses.reduce((s, e) => s + e.amount, 0),
  }
}
