import type { Doc, Row } from './doc.ts'
import { emptyLedger, ledgerAfterChange, type Ledger } from './ledger.ts'

/**
 * Group data (scope `g:<groupId>`): shared by every member of a group.
 * All money is integer minor units. Every command carries the acting member and a timestamp,
 * which also drives the activity feed.
 *
 * Tables: info (one row, id = groupId), members, expenses (payers/shares embedded), settlements,
 * activity, ledger (one row 'sum': running balances, see ledger.ts). `applyGroup` is the single definition of what a command does; the server runs it to
 * change stored rows and the app runs it to show unconfirmed changes instantly.
 */

export type GroupKindT = 'home' | 'trip' | 'couple' | 'friends' | 'other'
export type SplitTypeT = 'equal' | 'exact' | 'percent' | 'shares'

export type GroupInfo = {
  id: string
  name: string
  emoji: string
  kind: string
  currency: string
  simplifyDebts: boolean
  createdBy: string
  createdAt: number
  updatedAt: number
}
export type GroupMember = {
  id: string
  name: string
  userId: string | null
  upiVpa: string | null
  addedBy: string
  addedAt: number
  removedAt: number | null
}
export type Allocation = { memberId: string; amount: number }
export type ShareAllocation = { memberId: string; amount: number; weight: number | null }
export type GroupExpense = {
  id: string
  description: string
  amount: number
  currency: string
  category: string
  spentAt: number
  splitType: string
  note: string | null
  merchantKey: string | null
  sourceTxnId: string | null
  createdBy: string
  createdAt: number
  updatedBy: string
  updatedAt: number
  deletedAt: number | null
  payers: Allocation[]
  shares: ShareAllocation[]
}
/** One row per payer and per participant of an expense (derived from the expense). */
export type GroupSplitRow = { id: string; expenseId: string; memberId: string; role: 'payer' | 'share'; amount: number; weight: number | null }
export type GroupSettlement = {
  id: string
  fromMember: string
  toMember: string
  amount: number
  currency: string
  method: string
  note: string | null
  settledAt: number
  createdBy: string
  createdAt: number
  deletedAt: number | null
}
export type GroupActivity = { id: string; kind: string; actor: string; subjectId: string; title: string; amount: number | null; at: number }

type ExpenseArgs = {
  id: string
  description: string
  amount: number
  currency: string
  category: string
  spentAt: number
  splitType: SplitTypeT
  note: string | null
  payers: readonly Allocation[]
  shares: readonly ShareAllocation[]
  merchantKey: string | null
  sourceTxnId: string | null
  actor: string
  at: number
}

const ev =
  <N extends string, A>(name: N) =>
  (args: A) => ({ name, args })

/** Command constructors (names are stable: stored history uses them). */
export const groupEvents = {
  groupCreated: ev<
    'v1.GroupCreated',
    {
      groupId: string
      name: string
      emoji: string
      kind: GroupKindT
      currency: string
      creator: { memberId: string; name: string; userId: string; upiVpa: string | null }
      at: number
    }
  >('v1.GroupCreated'),
  groupUpdated: ev<'v1.GroupUpdated', { name?: string; emoji?: string; kind?: GroupKindT; simplifyDebts?: boolean; actor: string; at: number }>('v1.GroupUpdated'),
  memberAdded: ev<'v1.MemberAdded', { memberId: string; name: string; userId: string | null; upiVpa: string | null; actor: string; at: number }>('v1.MemberAdded'),
  /** A user who joined via invite link takes over a placeholder member (keeps its history). */
  memberClaimed: ev<'v1.MemberClaimed', { memberId: string; userId: string; name: string; upiVpa: string | null; at: number }>('v1.MemberClaimed'),
  memberUpdated: ev<'v1.MemberUpdated', { memberId: string; name?: string; upiVpa?: string | null; actor: string; at: number }>('v1.MemberUpdated'),
  memberRemoved: ev<'v1.MemberRemoved', { memberId: string; actor: string; at: number }>('v1.MemberRemoved'),
  expenseAdded: ev<'v1.ExpenseAdded', ExpenseArgs>('v1.ExpenseAdded'),
  expenseUpdated: ev<'v1.ExpenseUpdated', ExpenseArgs>('v1.ExpenseUpdated'),
  expenseDeleted: ev<'v1.ExpenseDeleted', { id: string; actor: string; at: number }>('v1.ExpenseDeleted'),
  settlementRecorded: ev<
    'v1.SettlementRecorded',
    { id: string; from: string; to: string; amount: number; currency: string; method: 'upi' | 'cash' | 'bank' | 'other'; note: string | null; settledAt: number; actor: string; at: number }
  >('v1.SettlementRecorded'),
  settlementDeleted: ev<'v1.SettlementDeleted', { id: string; actor: string; at: number }>('v1.SettlementDeleted'),
}

const activity = (d: Doc, id: string, kind: string, actor: string, subjectId: string, title: string, amount: number | null, at: number) =>
  d.put('activity', id, { id, kind, actor, subjectId, title, amount, at } satisfies GroupActivity)

const expenseBody = (e: ExpenseArgs) => ({
  description: e.description,
  amount: e.amount,
  currency: e.currency,
  category: e.category,
  spentAt: e.spentAt,
  splitType: e.splitType,
  note: e.note,
  merchantKey: e.merchantKey,
  payers: e.payers.map((p) => ({ memberId: p.memberId, amount: p.amount })),
  shares: e.shares.map((s) => ({ memberId: s.memberId, amount: s.amount, weight: s.weight ?? null })),
})

/** The expense / settlement a command changes (its balance effect is updated in the ledger). */
const ledgerTarget = (name: string, a: Record<string, any>): { tbl: 'expenses' | 'settlements'; id: string } | null => {
  if (typeof a?.id !== 'string') return null
  if (name === 'v1.ExpenseAdded' || name === 'v1.ExpenseUpdated' || name === 'v1.ExpenseDeleted') return { tbl: 'expenses', id: a.id }
  if (name === 'v1.SettlementRecorded' || name === 'v1.SettlementDeleted') return { tbl: 'settlements', id: a.id }
  return null
}

/**
 * Apply one group command: its rows, then the running balances. Never throws on unknown or stale
 * input (validation happens before). Reads only the rows listed by needsOf().
 */
export const applyGroup = (d: Doc, name: string, a: Record<string, any>) => {
  const target = ledgerTarget(name, a)
  const before = target ? d.get(target.tbl, target.id) : undefined
  applyGroupRows(d, name, a)
  if (name === 'v1.GroupCreated' && !d.get('ledger', 'sum')) d.put('ledger', 'sum', emptyLedger(a.at))
  // no ledger yet (a group from before running totals): the server builds it before applying
  const L = d.get<Ledger>('ledger', 'sum')
  if (!L) return
  let next = target ? ledgerAfterChange(L, target.tbl, before, d.get(target.tbl, target.id)) : L
  if (typeof a.at === 'number' && a.at > next.lastAt) next = { ...next, lastAt: a.at }
  if (next !== L) d.put('ledger', 'sum', next)
}

const applyGroupRows = (d: Doc, name: string, a: Record<string, any>) => {
  switch (name) {
    case 'v1.GroupCreated': {
      d.put('info', a.groupId, {
        id: a.groupId,
        name: a.name,
        emoji: a.emoji,
        kind: a.kind,
        currency: a.currency,
        simplifyDebts: true,
        createdBy: a.creator.memberId,
        createdAt: a.at,
        updatedAt: a.at,
      } satisfies GroupInfo)
      d.put('members', a.creator.memberId, {
        id: a.creator.memberId,
        name: a.creator.name,
        userId: a.creator.userId,
        upiVpa: a.creator.upiVpa,
        addedBy: a.creator.memberId,
        addedAt: a.at,
        removedAt: null,
      } satisfies GroupMember)
      activity(d, `group:${a.groupId}`, 'group_created', a.creator.memberId, a.groupId, a.name, null, a.at)
      return
    }
    case 'v1.GroupUpdated': {
      const info = d.all<GroupInfo>('info')[0]
      if (info) {
        const p: Row = { updatedAt: a.at }
        for (const k of ['name', 'emoji', 'kind', 'simplifyDebts']) if (a[k] !== undefined) p[k] = a[k]
        d.patch('info', info.id, p)
      }
      activity(d, `group-upd:${a.at}:${a.actor}`, 'group_updated', a.actor, '', a.name ?? '', null, a.at)
      return
    }
    case 'v1.MemberAdded':
      d.put('members', a.memberId, { id: a.memberId, name: a.name, userId: a.userId, upiVpa: a.upiVpa, addedBy: a.actor, addedAt: a.at, removedAt: null } satisfies GroupMember)
      activity(d, `member:${a.memberId}`, 'member_added', a.actor, a.memberId, a.name, null, a.at)
      return
    case 'v1.MemberClaimed':
      d.patch('members', a.memberId, { userId: a.userId, name: a.name, upiVpa: a.upiVpa })
      activity(d, `member-claim:${a.memberId}`, 'member_joined', a.memberId, a.memberId, a.name, null, a.at)
      return
    case 'v1.MemberUpdated': {
      const p: Row = {}
      if (a.name !== undefined) p.name = a.name
      if (a.upiVpa !== undefined) p.upiVpa = a.upiVpa
      if (Object.keys(p).length) d.patch('members', a.memberId, p)
      return
    }
    case 'v1.MemberRemoved':
      d.patch('members', a.memberId, { removedAt: a.at })
      activity(d, `member-rm:${a.memberId}:${a.at}`, 'member_removed', a.actor, a.memberId, '', null, a.at)
      return
    case 'v1.ExpenseAdded': {
      const e = a as ExpenseArgs
      d.put('expenses', e.id, {
        id: e.id,
        ...expenseBody(e),
        sourceTxnId: e.sourceTxnId,
        createdBy: e.actor,
        createdAt: e.at,
        updatedBy: e.actor,
        updatedAt: e.at,
        deletedAt: null,
      } satisfies GroupExpense)
      activity(d, `exp:${e.id}`, 'expense_added', e.actor, e.id, e.description, e.amount, e.at)
      return
    }
    case 'v1.ExpenseUpdated': {
      const e = a as ExpenseArgs
      d.patch('expenses', e.id, { ...expenseBody(e), updatedBy: e.actor, updatedAt: e.at })
      activity(d, `exp-upd:${e.id}:${e.at}`, 'expense_updated', e.actor, e.id, e.description, e.amount, e.at)
      return
    }
    case 'v1.ExpenseDeleted': {
      const existing = d.get<GroupExpense>('expenses', a.id)
      d.patch('expenses', a.id, { deletedAt: a.at, updatedBy: a.actor, updatedAt: a.at })
      activity(d, `exp-del:${a.id}`, 'expense_deleted', a.actor, a.id, existing?.description ?? '', existing?.amount ?? null, a.at)
      return
    }
    case 'v1.SettlementRecorded':
      d.put('settlements', a.id, {
        id: a.id,
        fromMember: a.from,
        toMember: a.to,
        amount: a.amount,
        currency: a.currency,
        method: a.method,
        note: a.note,
        settledAt: a.settledAt,
        createdBy: a.actor,
        createdAt: a.at,
        deletedAt: null,
      } satisfies GroupSettlement)
      activity(d, `settle:${a.id}`, 'settlement', a.actor, a.id, `${a.from}→${a.to}`, a.amount, a.at)
      return
    case 'v1.SettlementDeleted':
      d.patch('settlements', a.id, { deletedAt: a.at })
      activity(d, `settle-del:${a.id}`, 'settlement_deleted', a.actor, a.id, '', null, a.at)
      return
    default:
      return
  }
}

/** The per-payer / per-participant rows the ledger works with. */
export const splitsOf = (expenses: readonly GroupExpense[]): GroupSplitRow[] => {
  const out: GroupSplitRow[] = []
  for (const e of expenses) {
    for (const p of e.payers ?? []) out.push({ id: `${e.id}:p:${p.memberId}`, expenseId: e.id, memberId: p.memberId, role: 'payer', amount: p.amount, weight: null })
    for (const s of e.shares ?? []) out.push({ id: `${e.id}:s:${s.memberId}`, expenseId: e.id, memberId: s.memberId, role: 'share', amount: s.amount, weight: s.weight ?? null })
  }
  return out
}

/** Everything a screen needs about one group, from its rows. */
export type GroupData = {
  info: GroupInfo | undefined
  members: GroupMember[]
  expenses: GroupExpense[]
  splits: GroupSplitRow[]
  settlements: GroupSettlement[]
  activity: GroupActivity[]
}

export const groupData = (d: Doc): GroupData => {
  const expenses = d.all<GroupExpense>('expenses')
  return {
    info: d.all<GroupInfo>('info')[0],
    members: d.all<GroupMember>('members').sort((a, b) => a.addedAt - b.addedAt),
    expenses,
    splits: splitsOf(expenses),
    settlements: d.all<GroupSettlement>('settlements'),
    activity: d.all<GroupActivity>('activity').sort((a, b) => b.at - a.at),
  }
}
