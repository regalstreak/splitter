import { allocateByWeights, balancesWith, groupDebts, netBalances, simplifyDebts, type Debt, type LedgerExpense, type LedgerSettlement } from '@splitter/core'

import type { Row } from './doc.ts'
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

// ---- running totals ----------------------------------------------------------------------------

/**
 * A group's balances as running totals (row `ledger/sum` in every group scope). Every change to an
 * expense or settlement subtracts its old contribution and adds its new one, so reading balances
 * never needs the group's history. Same arithmetic as netBalances / pairwiseDebts.
 */
export type Ledger = {
  id: 'sum'
  /** member → net (positive = is owed) */
  net: Record<string, number>
  /** "a|b" (a < b) → amount a owes b (negative: b owes a), before simplification */
  pairs: Record<string, number>
  /** total of live expenses */
  total: number
  /** number of live expenses */
  count: number
  /** latest activity time */
  lastAt: number
}

export const emptyLedger = (at = 0): Ledger => ({ id: 'sum', net: {}, pairs: {}, total: 0, count: 0, lastAt: at })

const bump = (m: Record<string, number>, k: string, v: number) => {
  const n = (m[k] ?? 0) + v
  if (n === 0) delete m[k]
  else m[k] = n
}

const addPair = (pairs: Record<string, number>, from: string, to: string, amount: number) => {
  if (from === to || amount === 0) return
  const [a, b, sign] = from < to ? [from, to, 1] : [to, from, -1]
  bump(pairs, `${a}|${b}`, sign * amount)
}

/** Add (sign 1) or remove (sign -1) one live expense's effect. */
const expenseEffect = (L: Ledger, e: GroupExpense, sign: 1 | -1) => {
  const payers = (e.payers ?? []).map((p) => ({ id: p.memberId, amount: p.amount }))
  const shares = (e.shares ?? []).map((s) => ({ id: s.memberId, amount: s.amount }))
  for (const p of payers) bump(L.net, p.id, sign * p.amount)
  for (const s of shares) bump(L.net, s.id, -sign * s.amount)
  const paidTotal = payers.reduce((n, p) => n + p.amount, 0)
  if (paidTotal > 0) {
    for (const share of shares) {
      if (share.amount === 0) continue
      const parts = payers.length === 1 ? [{ id: payers[0]!.id, amount: share.amount }] : allocateByWeights(share.amount, payers.map((p) => ({ id: p.id, weight: p.amount })))
      for (const part of parts) addPair(L.pairs, share.id, part.id, sign * part.amount)
    }
  }
  L.total += sign * e.amount
  L.count += sign
}

const settlementEffect = (L: Ledger, s: GroupSettlement, sign: 1 | -1) => {
  bump(L.net, s.fromMember, sign * s.amount)
  bump(L.net, s.toMember, -sign * s.amount)
  addPair(L.pairs, s.toMember, s.fromMember, sign * s.amount)
}

const cloneLedger = (L: Ledger): Ledger => ({ ...L, net: { ...L.net }, pairs: { ...L.pairs } })

/** The ledger after one expense/settlement row changed from `before` to `after` (either may be missing). */
export const ledgerAfterChange = (L: Ledger, tbl: 'expenses' | 'settlements', before: Row | undefined, after: Row | undefined): Ledger => {
  const live = (r: Row | undefined) => Boolean(r) && (r as { deletedAt: number | null }).deletedAt === null
  if (!live(before) && !live(after)) return L
  if (before === after) return L
  const next = cloneLedger(L)
  if (tbl === 'expenses') {
    if (live(before)) expenseEffect(next, before as GroupExpense, -1)
    if (live(after)) expenseEffect(next, after as GroupExpense, 1)
  } else {
    if (live(before)) settlementEffect(next, before as GroupSettlement, -1)
    if (live(after)) settlementEffect(next, after as GroupSettlement, 1)
  }
  return next
}

/** Build a ledger from scratch (backfill for groups created before running totals existed). */
export const ledgerFrom = (expenses: readonly GroupExpense[], settlements: readonly GroupSettlement[], lastAt = 0): Ledger => {
  const L = emptyLedger(lastAt)
  for (const e of expenses) if (e.deletedAt === null) expenseEffect(L, e, 1)
  for (const s of settlements) if (s.deletedAt === null) settlementEffect(L, s, 1)
  return L
}

/** Balances from the running totals: identical to summarizeGroup over the full history. */
export const summarizeLedger = (L: Ledger | undefined, simplify: boolean, myMemberId: string | null): GroupBalanceSummary => {
  const net = new Map(Object.entries(L?.net ?? {}))
  let debts: Debt[]
  if (simplify) debts = simplifyDebts(net)
  else {
    debts = []
    for (const [key, v] of Object.entries(L?.pairs ?? {})) {
      if (v === 0) continue
      const [a, b] = key.split('|') as [string, string]
      debts.push(v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v })
    }
    debts.sort((x, y) => y.amount - x.amount || x.from.localeCompare(y.from) || x.to.localeCompare(y.to))
  }
  const withMe = myMemberId ? balancesWith(debts, myMemberId) : new Map<string, number>()
  return {
    net: Object.fromEntries(net),
    debts,
    withMe: Object.fromEntries(withMe),
    myNet: myMemberId ? (net.get(myMemberId) ?? 0) : 0,
    totalSpend: L?.total ?? 0,
  }
}
