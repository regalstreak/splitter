import type { Debt } from '@splitter/core'
import { summarizeLedger, userEvents, type GroupMember } from '@splitter/schema'
import { Component, useEffect, useMemo, type ReactNode } from 'react'
import { create } from 'zustand'

import { useMe } from './session.ts'
import { useGroupSmall, useUserSmall } from './data.ts'
import { useUserStore } from './stores.ts'

/**
 * Cross-group aggregation: a compact summary of every group I'm in, for the Home / Groups screens.
 * Built from each group's small tables (info, members, running balances): no expense history is
 * read, however old the group.
 */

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
  expenseCount: number
  lastActivityAt: number
  loaded: boolean
}

export const useHub = create<{ groups: Record<string, GroupSummary> }>(() => ({ groups: {} }))

export const useGroupSummary = (id: string) => useHub((s) => s.groups[id])

/** Groups I'm in (not left), newest first. */
export const useMyGroups = () => {
  const { groups } = useUserSmall()
  return useMemo(() => groups.filter((g) => g.leftAt === null), [groups])
}

const GroupWatcher = ({ groupId, cachedName, cachedEmoji, myMemberIdHint }: { groupId: string; cachedName: string; cachedEmoji: string; myMemberIdHint: string | null }) => {
  const me = useMe()
  const userStore = useUserStore()
  const { info, members, ledger, loaded } = useGroupSmall(groupId)
  const myMemberId = members.find((m) => m.userId === me.userId && m.removedAt === null)?.id ?? myMemberIdHint

  const summary = useMemo<GroupSummary>(() => {
    const s = summarizeLedger(ledger, info?.simplifyDebts ?? true, myMemberId)
    return {
      id: groupId,
      name: info?.name || cachedName,
      emoji: info?.emoji || cachedEmoji,
      kind: info?.kind ?? 'friends',
      currency: info?.currency ?? 'INR',
      simplify: info?.simplifyDebts ?? true,
      members,
      myMemberId,
      myNet: s.myNet,
      withMe: s.withMe,
      debts: s.debts,
      totalSpend: s.totalSpend,
      expenseCount: ledger?.count ?? 0,
      lastActivityAt: ledger?.lastAt ?? info?.createdAt ?? 0,
      loaded: loaded && Boolean(info),
    }
  }, [groupId, info, members, ledger, loaded, myMemberId, cachedName, cachedEmoji])

  useEffect(() => {
    useHub.setState((s) => ({ groups: { ...s.groups, [groupId]: summary } }))
  }, [groupId, summary])

  // keep my data's cached group name / my member id fresh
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
    console.warn('group summary failed', e)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Mount once inside the signed-in area. */
export const GroupsHub = () => {
  const groups = useMyGroups()
  useEffect(() => {
    const ids = new Set(groups.map((g) => g.id))
    useHub.setState((s) => ({ groups: Object.fromEntries(Object.entries(s.groups).filter(([id]) => ids.has(id))) }))
  }, [groups])
  return (
    <>
      {groups.map((g) => (
        <Boundary key={g.id}>
          <GroupWatcher groupId={g.id} cachedName={g.name} cachedEmoji={g.emoji} myMemberIdHint={g.myMemberId} />
        </Boundary>
      ))}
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
