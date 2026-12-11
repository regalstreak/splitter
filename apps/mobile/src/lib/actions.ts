import { categorize, computeShares, emptyHints, merchantKey, recordSplit, type Participant, type SplitHints, type SplitType } from '@splitter/core'
import { groupEvents, newId, userEvents, type Txn } from '@splitter/schema'

import { api, type InboxTxn } from './api.ts'
import { kv } from './prefs.ts'
import { useSession } from './session.ts'
import { getGroupStore, getUserStore, type GroupStore, type UserStore } from './stores.ts'
import { groupView, syncNow, useData, userView } from './data.ts'
import { useHub } from './hub.tsx'

const now = () => Date.now()

// ---- groups ---------------------------------------------------------------------------------

export const createGroup = async (input: { name: string; emoji: string; kind: 'home' | 'trip' | 'couple' | 'friends' | 'other'; currency: string; members: { name: string; upiVpa?: string | null }[] }) => {
  const session = useSession.getState().session!
  const userStore = await getUserStore()
  const profile = userView().profile
  const groupId = newId(16)
  const myMemberId = newId(10)
  const groupStore = await getGroupStore(groupId)
  const at = now()
  groupStore.commit(
    groupEvents.groupCreated({
      groupId,
      name: input.name,
      emoji: input.emoji,
      kind: input.kind,
      currency: input.currency,
      creator: { memberId: myMemberId, name: profile?.name || session.name, userId: session.userId, upiVpa: profile?.upiVpa ?? null },
      at,
    }),
    ...input.members.map((m) => groupEvents.memberAdded({ memberId: newId(10), name: m.name, userId: null, upiVpa: m.upiVpa ?? null, actor: myMemberId, at })),
  )
  userStore.commit(userEvents.groupJoined({ id: groupId, name: input.name, emoji: input.emoji, kind: input.kind, myMemberId, at }))
  // Register the group server-side right away when online (otherwise first sync does it).
  api.invite(groupId, input.name).catch(() => {})
  return groupId
}

export const addMember = (groupStore: GroupStore, actor: string, name: string, upiVpa: string | null) =>
  groupStore.commit(groupEvents.memberAdded({ memberId: newId(10), name, userId: null, upiVpa, actor, at: now() }))

/** Join flow: server membership → open the group store → wait for the first sync. */
export const joinGroup = async (code: string) => {
  const { groupId, name } = await api.join(code)
  const store = await getGroupStore(groupId)
  useData.setState((s) => (s.scopes[`g:${groupId}`] ? s : { scopes: { ...s.scopes, [`g:${groupId}`]: { version: 0, tables: new Map() } } }))
  const start = Date.now()
  while (!groupView(groupId).info && Date.now() - start < 15_000) {
    await syncNow()
    if (!groupView(groupId).info) await new Promise((r) => setTimeout(r, 500))
  }
  const info = groupView(groupId).info
  return { groupId, name: info?.name ?? name ?? 'Group', emoji: info?.emoji ?? '👥', kind: info?.kind ?? 'friends', store }
}

/** After joining: take over a placeholder member ("I'm Rahul") or add yourself as new. */
export const claimMembership = async (groupId: string, memberId: string | null) => {
  const session = useSession.getState().session!
  const userStore = await getUserStore()
  const store = await getGroupStore(groupId)
  const profile = userView().profile
  const name = profile?.name || session.name
  const upiVpa = profile?.upiVpa ?? null
  const at = now()
  let myMemberId = memberId
  if (memberId) store.commit(groupEvents.memberClaimed({ memberId, userId: session.userId, name, upiVpa, at }))
  else {
    myMemberId = newId(10)
    store.commit(groupEvents.memberAdded({ memberId: myMemberId, name, userId: session.userId, upiVpa, actor: myMemberId, at }))
  }
  const info = groupView(groupId).info
  userStore.commit(userEvents.groupJoined({ id: groupId, name: info?.name ?? 'Group', emoji: info?.emoji ?? '👥', kind: info?.kind ?? 'friends', myMemberId, at }))
}

/** Drop groups the server says we were removed from (their sync would be refused anyway). */
export const reconcileRemovedGroups = async () => {
  const { removed } = await api.groups()
  if (!removed.length) return 0
  const userStore = await getUserStore()
  const mine = new Set(userView().groups.map((g) => g.id))
  let n = 0
  for (const id of removed) {
    if (!mine.has(id)) continue
    userStore.commit(userEvents.groupLeft({ id, at: now() }))
    n++
  }
  return n
}

export const leaveGroup = async (groupId: string) => {
  const userStore = await getUserStore()
  userStore.commit(userEvents.groupLeft({ id: groupId, at: now() }))
  api.leave(groupId).catch(() => {})
}

// ---- expenses -------------------------------------------------------------------------------

export type ExpenseDraft = {
  id?: string
  description: string
  amount: number
  currency: string
  category: string
  spentAt: number
  splitType: SplitType
  payers: { memberId: string; amount: number }[]
  participants: Participant[]
  note?: string | null
  sourceTxnId?: string | null
}

export const buildShares = (d: ExpenseDraft) => computeShares(d.amount, d.splitType, d.participants)

export const saveExpense = (groupStore: GroupStore, actor: string, d: ExpenseDraft) => {
  const shares = buildShares(d)
  const weightById = new Map(d.participants.map((p) => [p.id, d.splitType === 'percent' || d.splitType === 'shares' ? (p.value ?? null) : null]))
  const args = {
    id: d.id ?? newId(16),
    description: d.description.trim() || 'Expense',
    amount: d.amount,
    currency: d.currency,
    category: d.category,
    spentAt: d.spentAt,
    splitType: d.splitType,
    note: d.note ?? null,
    payers: d.payers,
    shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: weightById.get(s.id) ?? null })),
    merchantKey: merchantKey(d.description),
    sourceTxnId: d.sourceTxnId ?? null,
    actor,
    at: now(),
  }
  groupStore.commit(d.id ? groupEvents.expenseUpdated(args) : groupEvents.expenseAdded(args))
  return { id: args.id, shares }
}

export const deleteExpense = (groupStore: GroupStore, actor: string, id: string) => groupStore.commit(groupEvents.expenseDeleted({ id, actor, at: now() }))

/** My member id in a group: the claimed member, else what my data remembers. */
export const myMemberIn = (_groupStore: GroupStore | null, _userStore: UserStore | null, groupId: string) => {
  const userId = useSession.getState().session?.userId
  return (
    groupView(groupId).members.find((m) => m.removedAt === null && m.userId === userId)?.id ??
    userView().groups.find((g) => g.id === groupId)?.myMemberId ??
    null
  )
}

/** A bank transaction back to "just mine": deletes the group expense it became, then unlinks. */
export const undoSplit = async (txn: Pick<Txn, 'id' | 'groupId' | 'expenseId'>) => {
  const userStore = await getUserStore()
  if (txn.groupId && txn.expenseId) {
    const groupStore = await getGroupStore(txn.groupId)
    const actor = myMemberIn(groupStore, userStore, txn.groupId)
    const live = groupView(txn.groupId).expenses.find((e) => e.id === txn.expenseId && e.deletedAt === null)
    if (live && actor) deleteExpense(groupStore, actor, txn.expenseId)
  }
  userStore.commit(userEvents.txnUnsplit({ id: txn.id, at: now() }))
}

export const recordSettlement = (groupStore: GroupStore, actor: string, s: { from: string; to: string; amount: number; currency: string; method: 'upi' | 'cash' | 'bank' | 'other'; note?: string | null }) =>
  groupStore.commit(
    groupEvents.settlementRecorded({ id: newId(16), from: s.from, to: s.to, amount: s.amount, currency: s.currency, method: s.method, note: s.note ?? null, settledAt: now(), actor, at: now() }),
  )

// ---- transactions ---------------------------------------------------------------------------

export const importTxn = (userStore: UserStore, t: InboxTxn) => userStore.commit(userEvents.txnImported({ ...t, at: now() }))

export const addManualTxn = (userStore: UserStore, t: { amount: number; currency: string; merchant: string; category?: string; occurredAt: number; direction?: 'debit' | 'credit'; note?: string | null }) => {
  const id = `man_${newId(16)}`
  userStore.commit(
    userEvents.txnImported({
      id,
      source: 'manual',
      amount: t.amount,
      currency: t.currency,
      direction: t.direction ?? 'debit',
      merchant: t.merchant,
      merchantKey: merchantKey(t.merchant),
      vpa: null,
      isP2P: false,
      category: t.category ?? categorize(t.merchant),
      accountLabel: 'Cash / manual',
      channel: 'other',
      occurredAt: t.occurredAt,
      note: t.note ?? null,
      at: now(),
    }),
    userEvents.txnStatusSet({ id, status: 'personal', at: now() }),
  )
  return id
}

export const setTxnStatus = (userStore: UserStore, id: string, status: 'new' | 'personal' | 'ignored' | 'settlement') =>
  userStore.commit(userEvents.txnStatusSet({ id, status, at: now() }))

export const setTxnCategory = (userStore: UserStore, txn: Txn, category: string, always: boolean) =>
  userStore.commit(always ? userEvents.ruleSet({ merchantKey: txn.merchantKey, category, at: now() }) : userEvents.txnEdited({ id: txn.id, category, at: now() }))

/** Link a bank transaction to a group expense (the expense itself is committed to the group store). */
export const markTxnSplit = (userStore: UserStore, txnId: string, groupId: string, expenseId: string, myShare: number) =>
  userStore.commit(userEvents.txnSplit({ id: txnId, groupId, expenseId, myShare, at: now() }))

/**
 * One-tap split: the transaction's full amount, paid by me, split equally between all active
 * members of the group. Used by the notification action.
 */
export const splitTxnEqually = async (txn: Pick<Txn, 'id' | 'amount' | 'currency' | 'merchant' | 'category' | 'occurredAt'>, groupId: string) => {
  const userStore = await getUserStore()
  const groupStore = await getGroupStore(groupId)
  const session = useSession.getState().session!
  const members = groupView(groupId).members.filter((m) => m.removedAt === null)
  const myMemberId = members.find((m) => m.userId === session.userId)?.id ?? userView().groups.find((g) => g.id === groupId)?.myMemberId
  if (!myMemberId) throw new Error("You're not a member of that group yet")
  const { id: expenseId, shares } = saveExpense(groupStore, myMemberId, {
    description: txn.merchant,
    amount: txn.amount,
    currency: txn.currency,
    category: txn.category,
    spentAt: txn.occurredAt,
    splitType: 'equal',
    payers: [{ memberId: myMemberId, amount: txn.amount }],
    participants: members.map((m) => ({ id: m.id })),
    sourceTxnId: txn.id,
  })
  const myShare = shares.find((s) => s.id === myMemberId)?.amount ?? 0
  markTxnSplit(userStore, txn.id, groupId, expenseId, myShare)
  const info = groupView(groupId).info
  rememberSplit(merchantKey(txn.merchant), { groupId, groupName: info?.name ?? 'Group', emoji: info?.emoji, memberCount: members.length })
  return { expenseId, myShare, members: members.length, groupName: info?.name ?? 'group' }
}

// ---- split hints (learned "merchant → group" suggestions, uploaded for push notifications) --

const HINTS_KEY = 'splitter.hints.v1'

export const getHints = () => kv.get<SplitHints>(HINTS_KEY, emptyHints())

export const rememberSplit = (key: string, group: { groupId: string; groupName: string; emoji?: string; memberCount: number }) => {
  const counts = kv.get<Record<string, number>>(`${HINTS_KEY}.counts`, {})
  counts[group.groupId] = (counts[group.groupId] ?? 0) + 1
  kv.set(`${HINTS_KEY}.counts`, counts)
  const hints = recordSplit(getHints(), key, group, now(), counts)
  kv.set(HINTS_KEY, hints)
  api.hints(hints).catch(() => {})
}

/** Seed hints so the very first notification can already suggest a group. */
export const syncHintsWithGroups = () => {
  const groups = Object.values(useHub.getState().groups).filter((g) => g.loaded)
  const hints = getHints()
  if (hints.favourite || groups.length === 0) return
  const best = [...groups].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]!
  const seeded: SplitHints = { ...hints, favourite: { groupId: best.id, groupName: best.name, emoji: best.emoji, memberCount: best.members.filter((m) => !m.removedAt).length, count: 0 } }
  kv.set(HINTS_KEY, seeded)
  api.hints(seeded).catch(() => {})
}

// ---- inbox ----------------------------------------------------------------------------------

let inboxInFlight: Promise<number> | null = null

/** Pull parsed mail transactions from the server into my data. */
export const pullInbox = () => {
  inboxInFlight ??= (async () => {
    try {
      const { items } = await api.inbox()
      if (items.length === 0) return 0
      const userStore = await getUserStore()
      userStore.commit(...items.map((t) => userEvents.txnImported({ ...t, at: now() })))
      await api.ack(items.map((i) => i.id))
      return items.length
    } finally {
      inboxInFlight = null
    }
  })()
  return inboxInFlight
}
