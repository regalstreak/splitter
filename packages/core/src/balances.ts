import { allocateByWeights, type Allocation } from './split.ts'

export type LedgerExpense = {
  id: string
  amount: number
  payers: Allocation[]
  shares: Allocation[]
}

export type LedgerSettlement = {
  id: string
  from: string // member who paid
  to: string // member who received
  amount: number
}

/** A directed debt: `from` owes `to` `amount`. */
export type Debt = { from: string; to: string; amount: number }

/**
 * Net balance per member. Positive = is owed money, negative = owes money.
 * Sum over all members is always 0.
 */
export const netBalances = (expenses: LedgerExpense[], settlements: LedgerSettlement[]): Map<string, number> => {
  const net = new Map<string, number>()
  const add = (id: string, v: number) => net.set(id, (net.get(id) ?? 0) + v)
  for (const e of expenses) {
    for (const p of e.payers) add(p.id, p.amount)
    for (const s of e.shares) add(s.id, -s.amount)
  }
  for (const s of settlements) {
    add(s.from, s.amount)
    add(s.to, -s.amount)
  }
  return net
}

/**
 * Pairwise debts without simplification: for every expense each participant owes each payer
 * proportionally to what that payer paid. Opposite debts between the same pair are netted.
 */
export const pairwiseDebts = (expenses: LedgerExpense[], settlements: LedgerSettlement[]): Debt[] => {
  const pair = new Map<string, number>() // key "a|b" with a<b → positive means a owes b
  const addDebt = (from: string, to: string, amount: number) => {
    if (from === to || amount === 0) return
    const [a, b, sign] = from < to ? [from, to, 1] : [to, from, -1]
    const key = `${a}|${b}`
    pair.set(key, (pair.get(key) ?? 0) + sign * amount)
  }
  for (const e of expenses) {
    const paidTotal = e.payers.reduce((s, p) => s + p.amount, 0)
    if (paidTotal <= 0) continue
    for (const share of e.shares) {
      if (share.amount === 0) continue
      const parts =
        e.payers.length === 1
          ? [{ id: e.payers[0]!.id, amount: share.amount }]
          : allocateByWeights(
              share.amount,
              e.payers.map((p) => ({ id: p.id, weight: p.amount })),
            )
      for (const part of parts) addDebt(share.id, part.id, part.amount)
    }
  }
  for (const s of settlements) addDebt(s.to, s.from, s.amount) // paying reduces from→to debt
  const debts: Debt[] = []
  for (const [key, v] of pair) {
    if (v === 0) continue
    const [a, b] = key.split('|') as [string, string]
    debts.push(v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v })
  }
  return debts.sort((x, y) => y.amount - x.amount || x.from.localeCompare(y.from) || x.to.localeCompare(y.to))
}

/**
 * Minimise the number of transfers: repeatedly match the largest debtor with the largest creditor.
 * Produces at most n-1 transfers.
 */
export const simplifyDebts = (net: Map<string, number>): Debt[] => {
  const creditors = [...net].filter(([, v]) => v > 0).map(([id, v]) => ({ id, v }))
  const debtors = [...net].filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v }))
  const byAmount = (a: { id: string; v: number }, b: { id: string; v: number }) => b.v - a.v || a.id.localeCompare(b.id)
  const debts: Debt[] = []
  while (creditors.length && debtors.length) {
    creditors.sort(byAmount)
    debtors.sort(byAmount)
    const c = creditors[0]!
    const d = debtors[0]!
    const amount = Math.min(c.v, d.v)
    debts.push({ from: d.id, to: c.id, amount })
    c.v -= amount
    d.v -= amount
    if (c.v === 0) creditors.shift()
    if (d.v === 0) debtors.shift()
  }
  return debts
}

export const groupDebts = (
  expenses: LedgerExpense[],
  settlements: LedgerSettlement[],
  simplify: boolean,
): Debt[] => (simplify ? simplifyDebts(netBalances(expenses, settlements)) : pairwiseDebts(expenses, settlements))

/** From `me`'s perspective: positive = they owe me, negative = I owe them. */
export const balancesWith = (debts: Debt[], me: string): Map<string, number> => {
  const out = new Map<string, number>()
  for (const d of debts) {
    if (d.to === me) out.set(d.from, (out.get(d.from) ?? 0) + d.amount)
    else if (d.from === me) out.set(d.to, (out.get(d.to) ?? 0) - d.amount)
  }
  return out
}
