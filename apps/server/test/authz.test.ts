import { describe, expect, it } from 'vitest'

import { authorizeGroupPush, ForbiddenEvent, type GroupState } from '../src/authz.ts'

const NOW = Date.UTC(2026, 11, 9)
const empty = (): GroupState => ({ creatorMemberId: null, slots: new Map(), records: new Map() })

// Alice creates the group (member mA), adds placeholders Bob (mB) and Carol (mC). Bob claims mB.
const created = () => {
  const ev = [
    { name: 'v1.GroupCreated', args: { groupId: 'g1', name: 'Flat', emoji: '', kind: 'home', currency: 'INR', creator: { memberId: 'mA', name: 'Alice', userId: 'uA', upiVpa: 'alice@okhdfc' }, at: NOW } },
    { name: 'v1.MemberAdded', args: { memberId: 'mB', name: 'Bob', userId: null, upiVpa: 'bob@ybl', actor: 'mA', at: NOW } },
    { name: 'v1.MemberAdded', args: { memberId: 'mC', name: 'Carol', userId: null, upiVpa: null, actor: 'mA', at: NOW } },
  ]
  let { state } = authorizeGroupPush(empty(), ev, 'uA', NOW)
  ;({ state } = authorizeGroupPush(state, [{ name: 'v1.MemberClaimed', args: { memberId: 'mB', userId: 'uB', name: 'Bob', upiVpa: 'bob@ybl', at: NOW } }], 'uB', NOW))
  return state
}

const expense = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  description: 'Dinner',
  amount: 300,
  currency: 'INR',
  category: 'eating_out',
  spentAt: NOW,
  splitType: 'equal',
  note: null,
  payers: [{ memberId: 'mA', amount: 300 }],
  shares: [
    { memberId: 'mA', amount: 100, weight: null },
    { memberId: 'mB', amount: 100, weight: null },
    { memberId: 'mC', amount: 100, weight: null },
  ],
  merchantKey: null,
  sourceTxnId: null,
  actor: 'mA',
  at: NOW,
  ...over,
})

const push = (state: GroupState, user: string, ...batch: { name: string; args: Record<string, unknown> }[]) => authorizeGroupPush(state, batch, user, NOW)
const rejects = (state: GroupState, user: string, ev: { name: string; args: Record<string, unknown> }, msg?: RegExp) =>
  expect(() => push(state, user, ev)).toThrow(msg ?? ForbiddenEvent)

describe('group authorisation', () => {
  it('creates a group and lets the creator add placeholders', () => {
    const s = created()
    expect(s.creatorMemberId).toBe('mA')
    expect(s.slots.get('mB')?.userId).toBe('uB')
    expect(s.slots.get('mC')?.userId).toBeNull()
  })

  it('rejects acting as another member', () => {
    rejects(created(), 'uB', { name: 'v1.ExpenseAdded', args: expense({ actor: 'mA' }) }, /own member/)
  })

  it('rejects users without a member slot', () => {
    rejects(created(), 'uX', { name: 'v1.ExpenseAdded', args: expense({ actor: 'mX' }) }, /not a member/)
  })

  it('accepts a valid expense and rejects totals that do not add up', () => {
    expect(push(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense() }).ops).toHaveLength(1)
    rejects(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense({ amount: 301 }) }, /add up/)
    rejects(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense({ amount: -5 }) })
  })

  it('rejects expenses that reference unknown members', () => {
    rejects(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense({ shares: [{ memberId: 'mZ', amount: 300, weight: null }] }) }, /Unknown member/)
  })

  it('stops a member from swapping a real friend’s UPI ID', () => {
    rejects(created(), 'uA', { name: 'v1.MemberUpdated', args: { memberId: 'mB', upiVpa: 'attacker@ybl', actor: 'mA', at: NOW } }, /edit yourself/)
  })

  it('lets you edit yourself, and the adder edit a placeholder, but not other members', () => {
    const s = created()
    push(s, 'uB', { name: 'v1.MemberUpdated', args: { memberId: 'mB', upiVpa: 'bob2@ybl', actor: 'mB', at: NOW } })
    push(s, 'uA', { name: 'v1.MemberUpdated', args: { memberId: 'mC', upiVpa: 'carol@ybl', actor: 'mA', at: NOW } })
    rejects(s, 'uB', { name: 'v1.MemberUpdated', args: { memberId: 'mC', upiVpa: 'bob@ybl', actor: 'mB', at: NOW } }, /edit yourself/)
  })

  it('stops claiming a slot that someone already took, or claiming for someone else', () => {
    const s = created()
    rejects(s, 'uX', { name: 'v1.MemberClaimed', args: { memberId: 'mB', userId: 'uX', name: 'X', upiVpa: null, at: NOW } }, /already taken/)
    rejects(s, 'uX', { name: 'v1.MemberClaimed', args: { memberId: 'mC', userId: 'uY', name: 'X', upiVpa: null, at: NOW } }, /for yourself/)
    rejects(s, 'uB', { name: 'v1.MemberClaimed', args: { memberId: 'mC', userId: 'uB', name: 'Bob', upiVpa: null, at: NOW } }, /already have a member/)
    expect(push(s, 'uC', { name: 'v1.MemberClaimed', args: { memberId: 'mC', userId: 'uC', name: 'Carol', upiVpa: null, at: NOW } }).ops[0]).toMatchObject({ type: 'claim', memberId: 'mC' })
  })

  it('lets a newly joined user add exactly one member for themselves', () => {
    const s = created()
    const join = (memberId: string, user = 'uD') => ({ name: 'v1.MemberAdded', args: { memberId, name: 'Dee', userId: user, upiVpa: null, actor: memberId, at: NOW } })
    const { state } = push(s, 'uD', join('mD'))
    expect(state.slots.get('mD')?.userId).toBe('uD')
    push(state, 'uD', join('mD')) // replay is fine
    rejects(state, 'uD', join('mD2'), /already have a member/)
    rejects(s, 'uB', join('mB2', 'uB'), /already have a member/)
  })

  it('never lets members be added with a real user id', () => {
    rejects(created(), 'uA', { name: 'v1.MemberAdded', args: { memberId: 'mD', name: 'D', userId: 'uD', upiVpa: null, actor: 'mA', at: NOW } }, /placeholders/)
  })

  it('only the creator can remove others; anyone can leave', () => {
    const s = created()
    rejects(s, 'uB', { name: 'v1.MemberRemoved', args: { memberId: 'mA', actor: 'mB', at: NOW } }, /creator/)
    const left = push(s, 'uB', { name: 'v1.MemberRemoved', args: { memberId: 'mB', actor: 'mB', at: NOW } })
    expect(left.ops).toContainEqual({ type: 'revokeAccess', userId: 'uB' })
    const kicked = push(s, 'uA', { name: 'v1.MemberRemoved', args: { memberId: 'mB', actor: 'mA', at: NOW } })
    expect(kicked.ops).toContainEqual({ type: 'revokeAccess', userId: 'uB' })
  })

  it('only people in an expense (or the creator) can edit or delete it', () => {
    let { state } = push(created(), 'uB', { name: 'v1.ExpenseAdded', args: expense({ id: 'e2', actor: 'mB', payers: [{ memberId: 'mB', amount: 200 }], amount: 200, shares: [{ memberId: 'mB', amount: 100, weight: null }, { memberId: 'mA', amount: 100, weight: null }] }) })
    // Carol claims her slot so she can push
    ;({ state } = push(state, 'uC', { name: 'v1.MemberClaimed', args: { memberId: 'mC', userId: 'uC', name: 'Carol', upiVpa: null, at: NOW } }))
    rejects(state, 'uC', { name: 'v1.ExpenseDeleted', args: { id: 'e2', actor: 'mC', at: NOW } }, /people in this expense/)
    push(state, 'uA', { name: 'v1.ExpenseDeleted', args: { id: 'e2', actor: 'mA', at: NOW } })
  })

  it('settlements must involve the person recording them', () => {
    const s = created()
    const settle = (actor: string, from: string, to: string) => ({ name: 'v1.SettlementRecorded', args: { id: 's1', from, to, amount: 100, currency: 'INR', method: 'cash', note: null, settledAt: NOW, actor, at: NOW } })
    push(s, 'uB', settle('mB', 'mB', 'mA'))
    rejects(s, 'uB', settle('mB', 'mC', 'mA'), /made or received/)
  })

  it('accepts exact replays from the same author (LiveStore re-push after rebase)', () => {
    let { state } = push(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense() })
    ;({ state } = push(state, 'uA', { name: 'v1.ExpenseAdded', args: expense() }))
    rejects(state, 'uB', { name: 'v1.ExpenseAdded', args: expense({ actor: 'mB' }) }, /already exists/)
  })

  it('rejects unknown events, bad timestamps and oversized strings', () => {
    rejects(created(), 'uA', { name: 'v1.Whatever', args: {} }, /Unsupported/)
    rejects(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense({ at: NOW + 10 * 864e5 }) }, /timestamp/)
    rejects(created(), 'uA', { name: 'v1.ExpenseAdded', args: expense({ description: 'x'.repeat(500) }) })
  })

  it('rejects a second GroupCreated on an existing group', () => {
    rejects(created(), 'uB', { name: 'v1.GroupCreated', args: { groupId: 'g1', name: 'Mine now', emoji: '', kind: 'home', currency: 'INR', creator: { memberId: 'mZ', name: 'B', userId: 'uB', upiVpa: null }, at: NOW } }, /already exists/)
  })
})
