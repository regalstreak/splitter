import { queryDb } from '@livestore/livestore'
import type { Debt } from '@splitter/core'
import { groupTables, summarizeGroup, userEvents, userTables, type GroupActivity, type GroupMember } from '@splitter/schema'
import { Component, Suspense, useEffect, useMemo, type ReactNode } from 'react'
import { create } from 'zustand'

import { timed } from './perf.ts'
import { useMe } from './session.ts'
import { useGroupStore, useUserStore } from './stores.ts'

/**
 * Cross-store aggregation. Every group lives in its own LiveStore; the hub keeps each joined
 * group's store open (so it syncs in the background) and publishes a compact summary that the
 * Home / Groups / Spend screens can read without loading every store themselves.
 */

export type MyShare = {
  groupId: string
  expenseId: string
  description: string
  category: string
  spentAt: number
  share: number
  paid: number
  /** whole bill */
  total: number
  /** member ids of whoever paid */
  payers: string[]
  currency: string
  sourceTxnId: string | null
}

export type GroupSummary = {
  id: string
  name: string
  emoji: string
  kind: string
  currency: string
  simplify: boolean
  members: GroupMember[]
  myMemberId: string | null
  myNet: number
  withMe: Record<string, number>
  debts: Debt[]
  totalSpend: number
  myShares: MyShare[]
  activity: GroupActivity[]
  expenseCount: number
  lastActivityAt: number
  loaded: boolean
  /** live expenses made from a bank transaction: sourceTxnId → that expense and my share of it */
  links: Record<string, { expenseId: string; myShare: number }>
  /** expenses deleted in this group (a split pointing at one of these is undone) */
  deleted: string[]
}

export const useHub = create<{ groups: Record<string, GroupSummary> }>(() => ({ groups: {} }))

export const useGroupSummary = (id: string) => useHub((s) => s.groups[id])

export const myGroups$ = queryDb(userTables.groups.where({ leftAt: null }).orderBy('joinedAt', 'desc'), { label: 'myGroups' })

const info$ = queryDb(groupTables.info.first(), { label: 'groupInfo' })
const members$ = queryDb(groupTables.members.orderBy('addedAt', 'asc'), { label: 'members' })
const expenses$ = queryDb(groupTables.expenses, { label: 'expenses' })
const splits$ = queryDb(groupTables.splits, { label: 'splits' })
const settlements$ = queryDb(groupTables.settlements, { label: 'settlements' })
const activity$ = queryDb(groupTables.activity.orderBy('at', 'desc').limit(15), { label: 'activity' })

const GroupWatcher = ({ groupId, cachedName, cachedEmoji, myMemberIdHint }: { groupId: string; cachedName: string; cachedEmoji: string; myMemberIdHint: string | null }) => {
  const me = useMe()
  const store = useGroupStore(groupId)
  const userStore = useUserStore()
  const info = store.useQuery(info$)
  const members = store.useQuery(members$)
  const expenses = store.useQuery(expenses$)
  const splits = store.useQuery(splits$)
  const settlements = store.useQuery(settlements$)
  const activity = store.useQuery(activity$)

  const myMemberId = members.find((m) => m.userId === me.userId)?.id ?? myMemberIdHint

  const summary = useMemo<GroupSummary>(() => timed(`groupSummary ${expenses.length}e`, () => {
    const s = summarizeGroup(expenses, splits, settlements, info?.simplifyDebts ?? true, myMemberId)
    const live = new Map(expenses.filter((e) => e.deletedAt === null).map((e) => [e.id, e]))
    const myShares: MyShare[] = []
    if (myMemberId) {
      const paid = new Map<string, number>()
      const payers = new Map<string, string[]>()
      for (const sp of splits) {
        if (sp.role !== 'payer') continue
        if (sp.memberId === myMemberId) paid.set(sp.expenseId, sp.amount)
        payers.set(sp.expenseId, [...(payers.get(sp.expenseId) ?? []), sp.memberId])
      }
      for (const sp of splits) {
        if (sp.role !== 'share' || sp.memberId !== myMemberId) continue
        const e = live.get(sp.expenseId)
        if (!e) continue
        myShares.push({
          groupId,
          expenseId: e.id,
          description: e.description,
          category: e.category,
          spentAt: e.spentAt,
          share: sp.amount,
          paid: paid.get(e.id) ?? 0,
          total: e.amount,
          payers: payers.get(e.id) ?? [],
          currency: e.currency,
          sourceTxnId: e.sourceTxnId,
        })
      }
    }
    const links: GroupSummary['links'] = {}
    for (const e of live.values()) {
      if (!e.sourceTxnId) continue
      const mine = myMemberId ? splits.find((sp) => sp.expenseId === e.id && sp.role === 'share' && sp.memberId === myMemberId) : undefined
      links[e.sourceTxnId] = { expenseId: e.id, myShare: mine?.amount ?? 0 }
    }
    return {
      id: groupId,
      links,
      deleted: expenses.filter((e) => e.deletedAt !== null).map((e) => e.id),
      name: info?.name || cachedName,
      emoji: info?.emoji || cachedEmoji,
      kind: info?.kind ?? 'friends',
      currency: info?.currency ?? 'INR',
      simplify: info?.simplifyDebts ?? true,
      members: [...members],
      myMemberId,
      myNet: s.myNet,
      withMe: s.withMe,
      debts: s.debts,
      totalSpend: s.totalSpend,
      myShares,
      activity: [...activity],
      expenseCount: live.size,
      lastActivityAt: activity[0]?.at ?? 0,
      loaded: Boolean(info),
    }
  }), [groupId, info, members, expenses, splits, settlements, activity, myMemberId, cachedName, cachedEmoji])

  useEffect(() => {
    useHub.setState((s) => ({ groups: { ...s.groups, [groupId]: summary } }))
  }, [groupId, summary])

  // keep the user store's cached group name / my member id fresh
  useEffect(() => {
    if (!info) return
    if (info.name !== cachedName || info.emoji !== cachedEmoji || (myMemberId && myMemberId !== myMemberIdHint)) {
      userStore.commit(userEvents.groupCached({ id: groupId, name: info.name, emoji: info.emoji, myMemberId: myMemberId ?? null }))
    }
  }, [info, cachedName, cachedEmoji, myMemberId, myMemberIdHint, groupId, userStore])

  return null
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(e: unknown) {
    console.warn('group store failed to load', e)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const splitTxns$ = queryDb(userTables.transactions.where({ status: 'split', deletedAt: null }), { label: 'splitTxns' })

/**
 * Keeps "split" bank transactions pointing at a live expense, whoever changed it (a friend on
 * their phone, an AI assistant): edited → my share follows; moved to another group → the link
 * follows; deleted → the transaction is mine again (unsplit).
 *
 * Only an expense seen as deleted undoes a split (one that hasn't synced yet is left alone), only
 * once every group has loaded (it may have moved to one that hasn't), and only after changes settle:
 * right after a save the summaries lag the user store by a render.
 */
const SplitReconciler = ({ groupIds }: { groupIds: string[] }) => {
  const userStore = useUserStore()
  const txns = userStore.useQuery(splitTxns$)
  const groups = useHub((s) => s.groups)
  useEffect(() => {
    const timer = setTimeout(() => reconcile(), 1500)
    return () => clearTimeout(timer)
    function reconcile() {
    const loaded = groupIds.every((id) => groups[id]?.loaded)
    const events = []
    for (const txn of txns) {
      const home = Object.values(groups).find((g) => g.links[txn.id])
      const link = home?.links[txn.id]
      if (home && link) {
        if (home.id !== txn.groupId || link.expenseId !== txn.expenseId || link.myShare !== txn.myShare) {
          events.push(userEvents.txnSplit({ id: txn.id, groupId: home.id, expenseId: link.expenseId, myShare: link.myShare, at: Date.now() }))
        }
      } else if (loaded && txn.groupId && txn.expenseId && groups[txn.groupId]?.deleted.includes(txn.expenseId)) {
        events.push(userEvents.txnUnsplit({ id: txn.id, at: Date.now() }))
      }
    }
    if (events.length) userStore.commit(...events)
    }
  }, [txns, groups, groupIds, userStore])
  return null
}

/** Mount once inside the signed-in area. */
export const GroupsHub = () => {
  const userStore = useUserStore()
  const groups = userStore.useQuery(myGroups$)
  const groupIds = useMemo(() => groups.map((g) => g.id), [groups])
  useEffect(() => {
    const ids = new Set(groups.map((g) => g.id))
    useHub.setState((s) => ({ groups: Object.fromEntries(Object.entries(s.groups).filter(([id]) => ids.has(id))) }))
  }, [groups])
  return (
    <>
      {groups.map((g) => (
        <Boundary key={g.id}>
          <Suspense fallback={null}>
            <GroupWatcher groupId={g.id} cachedName={g.name} cachedEmoji={g.emoji} myMemberIdHint={g.myMemberId} />
          </Suspense>
        </Boundary>
      ))}
      <SplitReconciler groupIds={groupIds} />
    </>
  )
}

/** People across all groups, merged by user id (or name for placeholders), with net balance to me. */
export const usePeople = () => {
  const groups = useHub((s) => s.groups)
  return useMemo(() => {
    const people = new Map<string, { key: string; name: string; net: number; groups: string[]; upiVpa: string | null }>()
    for (const g of Object.values(groups)) {
      for (const m of g.members) {
        if (m.id === g.myMemberId || m.removedAt) continue
        const key = m.userId ?? `${g.id}:${m.id}`
        const p = people.get(key) ?? { key, name: m.name, net: 0, groups: [], upiVpa: m.upiVpa }
        p.net += g.withMe[m.id] ?? 0
        p.groups.push(g.id)
        people.set(key, p)
      }
    }
    return [...people.values()].sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name))
  }, [groups])
}
