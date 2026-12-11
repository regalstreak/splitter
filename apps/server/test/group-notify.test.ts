import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GroupState } from '../src/authz.ts'
import { notifyGroupActivity } from '../src/group-notify.ts'

// Members: Alex (u_alex, the pusher), Saadat (u_saadat), Maya (u_maya), Ravi (placeholder, no app).
const state = (): GroupState => ({
  creatorMemberId: 'm_alex',
  records: new Map(),
  slots: new Map(
    [
      ['m_alex', 'u_alex'],
      ['m_saadat', 'u_saadat'],
      ['m_maya', 'u_maya'],
      ['m_ravi', null],
    ].map(([memberId, userId]) => [memberId!, { memberId: memberId!, userId: userId ?? null, addedBy: 'm_alex', removed: false }]),
  ),
})

/** Just enough D1 for the notifier: group name, user names, push tokens, the dedupe table. */
const fakeEnv = () => {
  const notified = new Set<string>()
  const users: Record<string, string> = { u_alex: 'Alex Kim', u_saadat: 'Saadat', u_maya: 'Maya' }
  const stmt = (sql: string) => ({
    bind: (...args: unknown[]) => ({
      first: async () => {
        if (sql.includes('FROM groups_registry')) return { name: 'Goa trip' }
        if (sql.includes('FROM users')) return { id: args[0], name: users[args[0] as string] }
        return null
      },
      all: async () => ({ results: sql.includes('push_tokens') ? [{ token: `ExponentPushToken[${args[0]}]` }] : [] }),
      run: async () => {
        if (!sql.includes('group_notified')) return { meta: { changes: 1 } }
        const key = `${args[0]}:${args[1]}`
        const fresh = !notified.has(key)
        notified.add(key)
        return { meta: { changes: fresh ? 1 : 0 } }
      },
    }),
  })
  return { DB: { prepare: stmt } } as never
}

let sent: { to: string; title: string; body: string; data: Record<string, unknown> }[] = []
beforeEach(() => {
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const msgs = JSON.parse(init.body) as typeof sent
      sent.push(...msgs)
      return new Response(JSON.stringify({ data: msgs.map(() => ({ status: 'ok' })) }))
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const expense = {
  name: 'v1.ExpenseAdded',
  args: {
    id: 'e1',
    description: 'Dinner',
    amount: 240000,
    currency: 'INR',
    payers: [{ memberId: 'm_alex', amount: 240000 }],
    shares: ['m_alex', 'm_saadat', 'm_maya', 'm_ravi'].map((memberId) => ({ memberId, amount: 60000 })),
  },
}

describe('group activity notifications', () => {
  it('tells everyone involved who has the app, not the person who added it', async () => {
    await notifyGroupActivity(fakeEnv(), 'g1', 'u_alex', [expense], state())
    expect(sent.map((m) => m.to).sort()).toEqual(['ExponentPushToken[u_maya]', 'ExponentPushToken[u_saadat]'])
    expect(sent[0]).toMatchObject({ title: 'Alex added “Dinner”', data: { type: 'group', groupId: 'g1', recordId: 'e1' } })
    expect(sent[0]!.body).toMatch(/^Goa trip · ₹2,400 · your share ₹600$/)
  })

  it('notifies once per expense, even when the batch is re-sent', async () => {
    const env = fakeEnv()
    await notifyGroupActivity(env, 'g1', 'u_alex', [expense], state())
    await notifyGroupActivity(env, 'g1', 'u_alex', [expense], state())
    expect(sent).toHaveLength(2)
  })

  it('says "paid you" to the other side of a payment', async () => {
    const pay = { name: 'v1.SettlementRecorded', args: { id: 's1', from: 'm_saadat', to: 'm_alex', amount: 50000, currency: 'INR' } }
    await notifyGroupActivity(fakeEnv(), 'g1', 'u_saadat', [pay], state())
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'ExponentPushToken[u_alex]', title: 'Saadat paid you ₹500', body: 'Goa trip · settled up' })
  })

  it('ignores other events', async () => {
    await notifyGroupActivity(fakeEnv(), 'g1', 'u_alex', [{ name: 'v1.GroupUpdated', args: { name: 'x' } }], state())
    expect(sent).toHaveLength(0)
  })
})
