import { describe, expect, it } from 'vitest'

import {
  balancesWith,
  computeShares,
  formatMoney,
  netBalances,
  pairwiseDebts,
  parseAmount,
  simplifyDebts,
  upiPayUrl,
  validateExpense,
} from '../src/index.ts'

describe('money', () => {
  it('parses user input into paise', () => {
    expect(parseAmount('1,234.5')).toBe(123450)
    expect(parseAmount('₹ 99')).toBe(9900)
    expect(parseAmount('0.07')).toBe(7)
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('1500', 'JPY')).toBe(1500)
  })
  it('formats INR with Indian grouping', () => {
    expect(formatMoney(12345678900)).toBe('₹12,34,56,789')
    expect(formatMoney(123450)).toBe('₹1,234.50')
    expect(formatMoney(-50000)).toBe('−₹500')
    expect(formatMoney(5000, 'INR', { sign: true })).toBe('+₹50')
    expect(formatMoney(25000000, 'INR', { compact: true })).toBe('₹2.5L')
    expect(formatMoney(123456, 'USD')).toBe('$1,234.56')
  })
})

describe('computeShares', () => {
  it('splits equally and distributes leftover paise deterministically', () => {
    const shares = computeShares(10000, 'equal', [{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    expect(shares).toEqual([
      { id: 'a', amount: 3334 },
      { id: 'b', amount: 3333 },
      { id: 'c', amount: 3333 },
    ])
    expect(shares.reduce((s, x) => s + x.amount, 0)).toBe(10000)
  })
  it('excludes participants with value 0 in equal mode', () => {
    expect(computeShares(900, 'equal', [{ id: 'a' }, { id: 'b', value: 0 }, { id: 'c' }])).toEqual([
      { id: 'a', amount: 450 },
      { id: 'c', amount: 450 },
    ])
  })
  it('splits by percent and shares', () => {
    expect(computeShares(10000, 'percent', [{ id: 'a', value: 50 }, { id: 'b', value: 25 }, { id: 'c', value: 25 }])).toEqual([
      { id: 'a', amount: 5000 },
      { id: 'b', amount: 2500 },
      { id: 'c', amount: 2500 },
    ])
    const s = computeShares(1001, 'shares', [{ id: 'a', value: 2 }, { id: 'b', value: 1 }])
    expect(s.reduce((x, y) => x + y.amount, 0)).toBe(1001)
    expect(s[0]!.amount).toBe(667)
  })
  it('validates exact and percent totals', () => {
    expect(() => computeShares(1000, 'exact', [{ id: 'a', value: 500 }, { id: 'b', value: 400 }])).toThrow(/add up/)
    expect(() => computeShares(1000, 'percent', [{ id: 'a', value: 50 }])).toThrow(/100%/)
  })
})

describe('balances', () => {
  const expenses = [
    // A paid 900 for A,B,C
    { id: 'e1', amount: 900, payers: [{ id: 'A', amount: 900 }], shares: [{ id: 'A', amount: 300 }, { id: 'B', amount: 300 }, { id: 'C', amount: 300 }] },
    // B paid 600 for B,C
    { id: 'e2', amount: 600, payers: [{ id: 'B', amount: 600 }], shares: [{ id: 'B', amount: 300 }, { id: 'C', amount: 300 }] },
  ]
  it('computes net balances that sum to zero', () => {
    const net = netBalances(expenses, [])
    expect(Object.fromEntries(net)).toEqual({ A: 600, B: 0, C: -600 })
  })
  it('pairwise debts keep who-owes-whom', () => {
    expect(pairwiseDebts(expenses, [])).toEqual([
      { from: 'B', to: 'A', amount: 300 },
      { from: 'C', to: 'A', amount: 300 },
      { from: 'C', to: 'B', amount: 300 },
    ])
  })
  it('simplify reduces number of transfers', () => {
    expect(simplifyDebts(netBalances(expenses, []))).toEqual([{ from: 'C', to: 'A', amount: 600 }])
  })
  it('settlements reduce debts', () => {
    const settled = pairwiseDebts(expenses, [{ id: 's', from: 'C', to: 'A', amount: 300 }])
    expect(settled).toEqual([
      { from: 'B', to: 'A', amount: 300 },
      { from: 'C', to: 'B', amount: 300 },
    ])
    expect(Object.fromEntries(balancesWith(settled, 'A'))).toEqual({ B: 300 })
  })
  it('validates expense invariants', () => {
    expect(validateExpense(expenses[0]!)).toBeNull()
    expect(validateExpense({ ...expenses[0]!, amount: 901 })).toMatch(/doesn't match/)
  })
})

describe('upi', () => {
  it('builds a upi:// link', () => {
    expect(upiPayUrl({ vpa: 'rahul@okaxis', name: 'Rahul S', amount: 46050, note: 'Splitter: Goa trip' })).toBe(
      'upi://pay?pa=rahul%40okaxis&pn=Rahul%20S&am=460.50&cu=INR&tn=Splitter%3A%20Goa%20trip',
    )
  })
})

import { categorize } from '../src/index.ts'
describe('categorize', () => {
  it('handles merchants and typed descriptions', () => {
    expect(categorize('SWIGGY')).toBe('food_delivery')
    expect(categorize('Groceries offline')).toBe('groceries')
    expect(categorize('Dinner at Toit')).toBe('eating_out')
    expect(categorize('Cab to airport')).toBe('transport')
    expect(categorize('Electricity bill')).toBe('bills')
    expect(categorize('Rahul Sharma', { isPersonToPerson: true })).toBe('transfers')
  })
})
