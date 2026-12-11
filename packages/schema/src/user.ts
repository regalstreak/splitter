import type { Doc, Row } from './doc.ts'

/**
 * A user's private data (scope `u:<userId>`), shared across their devices: bank/card
 * transactions (from mail or manual), budgets, category rules, profile and the groups they're in.
 * Tables: profile (one row, id 'me'), transactions, budgets (id = category), rules (id = merchantKey),
 * groups.
 */

export type TxnStatusT = 'new' | 'personal' | 'split' | 'ignored' | 'settlement'

export type Profile = { id: 'me'; userId: string; name: string; upiVpa: string | null; email: string | null; currency: string; updatedAt: number }
export type Txn = {
  id: string
  source: string
  amount: number
  currency: string
  direction: string
  merchant: string
  merchantKey: string
  vpa: string | null
  isP2P: boolean
  category: string
  accountLabel: string
  channel: string
  occurredAt: number
  note: string | null
  status: string
  groupId: string | null
  expenseId: string | null
  myShare: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}
export type Budget = { category: string; amount: number; updatedAt: number }
export type Rule = { merchantKey: string; category: string; createdAt: number }
export type MyGroup = { id: string; name: string; emoji: string; kind: string; myMemberId: string | null; joinedAt: number; leftAt: number | null }

type TxnFields = {
  id: string
  source: string
  amount: number
  currency: string
  direction: 'debit' | 'credit'
  merchant: string
  merchantKey: string
  vpa: string | null
  isP2P: boolean
  category: string
  accountLabel: string
  channel: string
  occurredAt: number
  note: string | null
  at: number
}

const ev =
  <N extends string, A>(name: N) =>
  (args: A) => ({ name, args })

export const userEvents = {
  profileSet: ev<'v1.ProfileSet', { userId: string; name: string; upiVpa: string | null; email: string | null; currency: string; at: number }>('v1.ProfileSet'),
  txnImported: ev<'v1.TxnImported', TxnFields>('v1.TxnImported'),
  txnEdited: ev<'v1.TxnEdited', { id: string; merchant?: string; category?: string; note?: string | null; amount?: number; occurredAt?: number; at: number }>('v1.TxnEdited'),
  txnStatusSet: ev<'v1.TxnStatusSet', { id: string; status: TxnStatusT; at: number }>('v1.TxnStatusSet'),
  txnSplit: ev<'v1.TxnSplit', { id: string; groupId: string; expenseId: string; myShare: number; at: number }>('v1.TxnSplit'),
  txnUnsplit: ev<'v1.TxnUnsplit', { id: string; at: number }>('v1.TxnUnsplit'),
  txnDeleted: ev<'v1.TxnDeleted', { id: string; at: number }>('v1.TxnDeleted'),
  budgetSet: ev<'v1.BudgetSet', { category: string; amount: number; at: number }>('v1.BudgetSet'),
  budgetRemoved: ev<'v1.BudgetRemoved', { category: string }>('v1.BudgetRemoved'),
  ruleSet: ev<'v1.RuleSet', { merchantKey: string; category: string; at: number }>('v1.RuleSet'),
  groupJoined: ev<'v1.GroupJoined', { id: string; name: string; emoji: string; kind: string; myMemberId: string | null; at: number }>('v1.GroupJoined'),
  groupCached: ev<'v1.GroupCached', { id: string; name: string; emoji: string; myMemberId: string | null }>('v1.GroupCached'),
  groupLeft: ev<'v1.GroupLeft', { id: string; at: number }>('v1.GroupLeft'),
}

/** Apply one user command. Never throws on unknown or stale input. */
export const applyUser = (d: Doc, name: string, a: Record<string, any>) => {
  switch (name) {
    case 'v1.ProfileSet':
      d.put('profile', 'me', { id: 'me', userId: a.userId, name: a.name, upiVpa: a.upiVpa, email: a.email, currency: a.currency, updatedAt: a.at } satisfies Profile)
      return
    case 'v1.TxnImported': {
      if (d.get('transactions', a.id)) return // first import wins
      const rule = d.get<Rule>('rules', a.merchantKey)
      d.put('transactions', a.id, {
        id: a.id,
        source: a.source,
        amount: a.amount,
        currency: a.currency,
        direction: a.direction,
        merchant: a.merchant,
        merchantKey: a.merchantKey,
        vpa: a.vpa,
        isP2P: a.isP2P,
        category: rule?.category ?? a.category,
        accountLabel: a.accountLabel,
        channel: a.channel,
        occurredAt: a.occurredAt,
        note: a.note,
        status: 'new',
        groupId: null,
        expenseId: null,
        myShare: null,
        createdAt: a.at,
        updatedAt: a.at,
        deletedAt: null,
      } satisfies Txn)
      return
    }
    case 'v1.TxnEdited': {
      const { id, at, ...patch } = a
      const p: Row = { updatedAt: at }
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) p[k] = v
      d.patch('transactions', id, p)
      return
    }
    case 'v1.TxnStatusSet': {
      const p: Row = { status: a.status, updatedAt: a.at }
      if (a.status !== 'split') Object.assign(p, { groupId: null, expenseId: null, myShare: null })
      d.patch('transactions', a.id, p)
      return
    }
    case 'v1.TxnSplit':
      d.patch('transactions', a.id, { status: 'split', groupId: a.groupId, expenseId: a.expenseId, myShare: a.myShare, updatedAt: a.at })
      return
    case 'v1.TxnUnsplit':
      d.patch('transactions', a.id, { status: 'new', groupId: null, expenseId: null, myShare: null, updatedAt: a.at })
      return
    case 'v1.TxnDeleted':
      d.patch('transactions', a.id, { deletedAt: a.at, updatedAt: a.at })
      return
    case 'v1.BudgetSet':
      d.put('budgets', a.category, { category: a.category, amount: a.amount, updatedAt: a.at } satisfies Budget)
      return
    case 'v1.BudgetRemoved':
      d.del('budgets', a.category)
      return
    case 'v1.RuleSet':
      d.put('rules', a.merchantKey, { merchantKey: a.merchantKey, category: a.category, createdAt: a.at } satisfies Rule)
      for (const t of d.all<Txn>('transactions')) if (t.merchantKey === a.merchantKey) d.patch('transactions', t.id, { category: a.category, updatedAt: a.at })
      return
    case 'v1.GroupJoined':
      d.put('groups', a.id, { id: a.id, name: a.name, emoji: a.emoji, kind: a.kind, myMemberId: a.myMemberId, joinedAt: a.at, leftAt: null } satisfies MyGroup)
      return
    case 'v1.GroupCached':
      d.patch('groups', a.id, { name: a.name, emoji: a.emoji, myMemberId: a.myMemberId })
      return
    case 'v1.GroupLeft':
      d.patch('groups', a.id, { leftAt: a.at })
      return
    default:
      return
  }
}

export type UserData = { profile: Profile | undefined; transactions: Txn[]; budgets: Budget[]; rules: Rule[]; groups: MyGroup[] }

export const userData = (d: Doc): UserData => ({
  profile: d.get<Profile>('profile', 'me'),
  transactions: d.all<Txn>('transactions').sort((a, b) => b.occurredAt - a.occurredAt),
  budgets: d.all<Budget>('budgets'),
  rules: d.all<Rule>('rules'),
  groups: d.all<MyGroup>('groups').sort((a, b) => b.joinedAt - a.joinedAt),
})
