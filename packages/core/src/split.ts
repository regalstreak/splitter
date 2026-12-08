/**
 * Split math. All amounts are integer minor units; every function is deterministic
 * (same inputs → same paise distribution on every device).
 */

export type SplitType = 'equal' | 'exact' | 'percent' | 'shares'

export type Participant = {
  id: string
  /**
   * equal: ignored (or 0 to exclude)
   * exact: amount in minor units
   * percent: percentage (may have decimals, e.g. 33.33)
   * shares: weight (e.g. 1, 2, 0.5)
   */
  value?: number
}

export type Allocation = { id: string; amount: number }

export class SplitError extends Error {}

/**
 * Distribute `total` across weights using the largest-remainder method.
 * Ties are broken by input order so results are stable across devices.
 */
export const allocateByWeights = (total: number, weights: { id: string; weight: number }[]): Allocation[] => {
  const positive = weights.filter((w) => w.weight > 0)
  if (positive.length === 0) throw new SplitError('Nobody to split with')
  const sum = positive.reduce((s, w) => s + w.weight, 0)
  const sign = total < 0 ? -1 : 1
  const abs = Math.abs(total)
  const raw = positive.map((w, index) => {
    const exact = (abs * w.weight) / sum
    const floor = Math.floor(exact + 1e-9)
    return { id: w.id, index, floor, rem: exact - floor }
  })
  let leftover = abs - raw.reduce((s, r) => s + r.floor, 0)
  const order = [...raw].sort((a, b) => b.rem - a.rem || a.index - b.index)
  const extra = new Map<string, number>()
  for (const r of order) {
    if (leftover <= 0) break
    extra.set(r.id, (extra.get(r.id) ?? 0) + 1)
    leftover--
  }
  return raw.map((r) => ({ id: r.id, amount: sign * (r.floor + (extra.get(r.id) ?? 0)) }))
}

export const computeShares = (total: number, type: SplitType, participants: Participant[]): Allocation[] => {
  if (!Number.isInteger(total)) throw new SplitError('Amount must be in minor units')
  if (total <= 0) throw new SplitError('Amount must be greater than zero')
  switch (type) {
    case 'equal': {
      const included = participants.filter((p) => p.value === undefined || p.value > 0)
      return allocateByWeights(
        total,
        included.map((p) => ({ id: p.id, weight: 1 })),
      )
    }
    case 'shares':
      return allocateByWeights(
        total,
        participants.map((p) => ({ id: p.id, weight: p.value ?? 0 })),
      )
    case 'percent': {
      const sum = participants.reduce((s, p) => s + (p.value ?? 0), 0)
      if (Math.abs(sum - 100) > 0.01) throw new SplitError(`Percentages add up to ${round2(sum)}%, not 100%`)
      return allocateByWeights(
        total,
        participants.map((p) => ({ id: p.id, weight: p.value ?? 0 })),
      )
    }
    case 'exact': {
      const allocations = participants
        .filter((p) => (p.value ?? 0) > 0)
        .map((p) => ({ id: p.id, amount: Math.round(p.value ?? 0) }))
      const sum = allocations.reduce((s, a) => s + a.amount, 0)
      if (sum !== total) throw new SplitError(`Amounts add up to ${sum}, not ${total}`)
      if (allocations.length === 0) throw new SplitError('Nobody to split with')
      return allocations
    }
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

export type ExpenseLike = {
  amount: number
  payers: Allocation[]
  shares: Allocation[]
}

/** Validate the invariants every expense must satisfy. Returns an error message or null. */
export const validateExpense = (e: ExpenseLike): string | null => {
  if (!Number.isInteger(e.amount) || e.amount <= 0) return 'Amount must be a positive whole number of minor units'
  if (e.payers.length === 0) return 'Someone has to pay'
  if (e.shares.length === 0) return 'Split with at least one person'
  for (const a of [...e.payers, ...e.shares]) {
    if (!Number.isInteger(a.amount) || a.amount < 0) return 'Amounts must be non-negative whole numbers'
  }
  const paid = e.payers.reduce((s, p) => s + p.amount, 0)
  const owed = e.shares.reduce((s, p) => s + p.amount, 0)
  if (paid !== e.amount) return `Paid total ${paid} doesn't match amount ${e.amount}`
  if (owed !== e.amount) return `Split total ${owed} doesn't match amount ${e.amount}`
  if (new Set(e.payers.map((p) => p.id)).size !== e.payers.length) return 'Duplicate payer'
  if (new Set(e.shares.map((p) => p.id)).size !== e.shares.length) return 'Duplicate participant'
  return null
}
