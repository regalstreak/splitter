/**
 * Push notifications for group activity: when a member adds an expense or records a payment,
 * everyone else it involves (and who has the app) hears about it. Called after the push passed
 * authorisation (sync.ts), so the event and its parties are already validated.
 */
import { formatMoney } from '@splitter/core'

import { getUser } from './db.ts'
import type { Env } from './env.ts'
import type { GroupState } from './authz.ts'
import { sendPush } from './push.ts'

type Ev = { name: string; args: Record<string, unknown> }
type Alloc = { memberId: string; amount: number }

const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'Someone'

export const notifyGroupActivity = async (env: Env, groupId: string, pusherUserId: string, batch: readonly Ev[], state: GroupState) => {
  const events = batch.filter((e) => e.name === 'v1.ExpenseAdded' || e.name === 'v1.SettlementRecorded')
  if (!events.length) return
  const [group, actorUser] = await Promise.all([
    env.DB.prepare('SELECT name FROM groups_registry WHERE id = ?').bind(groupId).first<{ name: string | null }>(),
    getUser(env, pusherUserId),
  ])
  const groupName = group?.name || 'your group'
  const actor = firstName(actorUser?.name)
  // member slot → app user (placeholders without an account get nothing)
  const userOf = (memberId: string) => {
    const slot = state.slots.get(memberId)
    return slot && !slot.removed && slot.userId && slot.userId !== pusherUserId ? slot.userId : null
  }

  for (const e of events) {
    const a = e.args
    const recordId = String(a.id ?? '')
    if (!recordId) continue
    // once per record, whatever retries happen
    const fresh = await env.DB.prepare('INSERT OR IGNORE INTO group_notified (group_id, record_id, created_at) VALUES (?, ?, ?)').bind(groupId, recordId, Date.now()).run()
    if (fresh.meta.changes !== 1) continue
    const currency = String(a.currency ?? 'INR')
    const money = (n: number) => formatMoney(n, currency)
    const sends: Promise<number>[] = []

    if (e.name === 'v1.ExpenseAdded') {
      const payers = (a.payers as Alloc[]) ?? []
      const shares = (a.shares as Alloc[]) ?? []
      const parties = new Set([...payers, ...shares].map((p) => p.memberId))
      for (const memberId of parties) {
        const userId = userOf(memberId)
        if (!userId) continue
        const share = shares.find((s) => s.memberId === memberId)?.amount ?? 0
        const paid = payers.find((p) => p.memberId === memberId)?.amount ?? 0
        const yours = paid > 0 ? `you paid ${money(paid)}` : share > 0 ? `your share ${money(share)}` : null
        sends.push(
          sendPush(env, userId, {
            title: `${actor} added “${String(a.description ?? 'an expense').slice(0, 60)}”`,
            body: [groupName, money(Number(a.amount)), yours].filter(Boolean).join(' · '),
            data: { type: 'group', groupId, recordId },
            channelId: 'transactions', // every installed app has this channel; an unknown one is dropped by Android
          }),
        )
      }
    } else {
      const from = String(a.from), to = String(a.to)
      const other = userOf(from) ? from : userOf(to) ? to : null
      const userId = other ? userOf(other) : null
      if (userId) {
        const actorPaid = state.slots.get(from)?.userId === pusherUserId
        sends.push(
          sendPush(env, userId, {
            title: actorPaid ? `${actor} paid you ${money(Number(a.amount))}` : `${actor} marked that you paid ${money(Number(a.amount))}`,
            body: `${groupName} · settled up`,
            data: { type: 'group', groupId, recordId },
            channelId: 'transactions', // every installed app has this channel; an unknown one is dropped by Android
          }),
        )
      }
    }
    await Promise.allSettled(sends)
  }
}
