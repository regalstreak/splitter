/**
 * Development-only load generator: floods the signed-in (test) account through the same events the
 * app writes, so performance can be checked with years of data. Never shipped in release UI.
 */
import { categorize, merchantKey } from '@splitter/core'
import { groupEvents, newId, userEvents } from '@splitter/schema'

import { createGroup } from './actions.ts'
import { getGroupStore, getUserStore } from './stores.ts'
import { groupSmall } from './data.ts'

const MERCHANTS = [
  'Swiggy', 'Zomato', 'Blinkit', 'Zepto', 'BigBasket', 'Uber India', 'Ola', 'Rapido', 'Amazon', 'Flipkart', 'Myntra', 'Starbucks',
  'Third Wave Coffee', 'Toit Brewpub', 'BookMyShow', 'PVR Cinemas', 'Netflix', 'Spotify', 'Airtel', 'BESCOM', 'Indian Oil', 'Apollo Pharmacy',
  'Cult.fit', 'MakeMyTrip', 'IRCTC', 'IndiGo', 'Nykaa', 'Decathlon', 'DMart', 'Chaayos', 'Dominos Pizza', 'McDonalds', 'Urban Company',
]
const ACCOUNTS = ['HDFC Card ••4521', 'ICICI Card ••0007', 'Axis A/c ••3456', 'SBI A/c ••9910']
const DESCRIPTIONS = ['Groceries', 'Dinner', 'Cab to airport', 'Electricity bill', 'Wifi', 'Rent', 'Drinks', 'Movie night', 'Hotel', 'Flight', 'Breakfast', 'Maid', 'Gas cylinder', 'Snacks', 'Petrol']

const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!
const rupees = (min: number, max: number) => Math.round((min + Math.random() * (max - min)) * 100)
const yieldToUi = () => new Promise((r) => setTimeout(r, 0))
const DAY = 864e5

export type StressResult = { events: number; ms: number }

/** `count` bank / manual transactions over the last `months` months, committed in batches. */
export const seedTransactions = async (count = 5000, months = 18): Promise<StressResult> => {
  const userStore = await getUserStore()
  const started = performance.now()
  const span = months * 30 * DAY
  const BATCH = 250
  for (let done = 0; done < count; done += BATCH) {
    const at = Date.now()
    const events = Array.from({ length: Math.min(BATCH, count - done) }, () => {
      const credit = Math.random() < 0.08
      const merchant = credit ? pick(['Salary', 'Refund', 'Rahul (UPI)', 'Cashback']) : pick(MERCHANTS)
      return userEvents.txnImported({
        id: `man_${newId(16)}`,
        source: 'manual',
        amount: credit ? rupees(200, 90000) : rupees(40, 4000),
        currency: 'INR',
        direction: credit ? 'credit' : 'debit',
        merchant,
        merchantKey: merchantKey(merchant),
        vpa: null,
        isP2P: false,
        category: categorize(merchant, { direction: credit ? 'credit' : 'debit' }),
        accountLabel: pick(ACCOUNTS),
        channel: Math.random() < 0.5 ? 'card' : 'upi',
        occurredAt: Date.now() - Math.floor(Math.random() * span),
        note: null,
        at,
      })
    })
    userStore.commit(...events)
    await yieldToUi()
  }
  return { events: count, ms: Math.round(performance.now() - started) }
}

/** A group with `people` members and `expenses` expenses spread over `months` months, plus some settle-ups. */
export const seedBusyGroup = async (expenses = 1500, people = 8, months = 12): Promise<StressResult & { groupId: string }> => {
  const started = performance.now()
  const groupId = await createGroup({
    name: `Load test ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`,
    emoji: '',
    kind: 'home',
    currency: 'INR',
    members: Array.from({ length: people - 1 }, (_, i) => ({ name: ['Rahul', 'Priya', 'Aman', 'Sneha', 'Kabir', 'Isha', 'Dev', 'Meera'][i] ?? `Friend ${i + 1}` })),
  })
  const store = await getGroupStore(groupId)
  const members = groupSmall(groupId).members.map((m) => m.id)
  const me = members[0]!
  const span = months * 30 * DAY
  const BATCH = 150
  for (let done = 0; done < expenses; done += BATCH) {
    const at = Date.now()
    const events = Array.from({ length: Math.min(BATCH, expenses - done) }, () => {
      const description = pick(DESCRIPTIONS)
      const amount = rupees(80, 8000)
      // I'm always in it (the server only lets me write expenses I'm part of or created)
      const others = members.filter((m) => m !== me && Math.random() < 0.6)
      const sharers = [me, ...others]
      const each = Math.floor(amount / sharers.length)
      const shares = sharers.map((m, i) => ({ memberId: m, amount: i === 0 ? amount - each * (sharers.length - 1) : each, weight: null }))
      return groupEvents.expenseAdded({
        id: newId(16),
        description,
        amount,
        currency: 'INR',
        category: categorize(description),
        spentAt: Date.now() - Math.floor(Math.random() * span),
        splitType: 'equal',
        note: null,
        payers: [{ memberId: pick(sharers), amount }],
        shares,
        merchantKey: merchantKey(description),
        sourceTxnId: null,
        actor: me,
        at,
      })
    })
    store.commit(...events)
    await yieldToUi()
  }
  const at = Date.now()
  store.commit(
    ...Array.from({ length: 60 }, () => {
      const other = pick(members.filter((m) => m !== me))
      const [from, to] = Math.random() < 0.5 ? [me, other] : [other, me]
      return groupEvents.settlementRecorded({ id: newId(16), from, to, amount: rupees(100, 3000), currency: 'INR', method: 'upi', note: null, settledAt: Date.now() - Math.floor(Math.random() * span), actor: me, at })
    }),
  )
  return { groupId, events: expenses + 60, ms: Math.round(performance.now() - started) }
}
