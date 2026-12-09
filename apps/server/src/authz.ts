/**
 * Server-side authorisation for group store events.
 *
 * The phone is not trusted. Every event pushed to a `group-<id>` store is checked against a
 * projection of the group kept in D1 (member slots → user, records → who created them and who is
 * involved). Rules:
 *
 *  - `actor` must be the pusher's own member slot. Nobody can act as someone else.
 *  - Members are added only as placeholders (no userId). A user takes a placeholder with
 *    MemberClaimed, only for themselves, only if the slot is unclaimed (atomic in D1).
 *  - A member can edit themselves; a placeholder can be edited by whoever added it or the group
 *    creator (so nobody can swap a friend's UPI ID to their own).
 *  - Members can be removed by the creator or leave themselves.
 *  - Expenses/settlements can only reference live members. They can be edited/deleted by their
 *    creator, anyone involved in them, or the group creator. Settlements must involve the pusher.
 *  - Amounts are positive integers and add up; strings are bounded; unknown events are rejected.
 *
 * LiveStore calls onPush before its own sequence check, so a validated push may be bounced and
 * re-sent after a rebase. Every rule therefore accepts an exact replay by the same author.
 */
import { isValidVpa } from '@splitter/core'

export type Slot = { memberId: string; userId: string | null; addedBy: string | null; removed: boolean }
export type GroupRecord = { id: string; kind: 'expense' | 'settlement'; createdBy: string; parties: string[]; deleted: boolean }
export type GroupState = { creatorMemberId: string | null; slots: Map<string, Slot>; records: Map<string, GroupRecord> }

export type Op =
  | { type: 'creator'; memberId: string }
  | { type: 'slot'; slot: Slot }
  | { type: 'claim'; memberId: string; userId: string }
  | { type: 'record'; record: GroupRecord }
  | { type: 'revokeAccess'; userId: string }

export class ForbiddenEvent extends Error {}

type Ev = { name: string; args: Record<string, unknown> }

const fail = (msg: string): never => {
  throw new ForbiddenEvent(msg)
}

const str = (v: unknown, field: string, max: number, min = 1) => {
  if (typeof v !== 'string' || v.length < min || v.length > max) fail(`Invalid ${field}`)
  return v as string
}
const optStr = (v: unknown, field: string, max: number) => (v === undefined || v === null ? v : str(v, field, max, 0))
const vpa = (v: unknown) => {
  if (v === undefined || v === null) return v
  if (typeof v !== 'string' || !isValidVpa(v)) fail('Invalid UPI ID')
  return v
}
const minor = (v: unknown, field: string) => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0 || v > 1e12) fail(`Invalid ${field}`)
  return v as number
}
const time = (v: unknown, now: number) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 946684800000 || v > now + 864e5) fail('Invalid timestamp')
  return v as number
}

export const cloneState = (s: GroupState): GroupState => ({
  creatorMemberId: s.creatorMemberId,
  slots: new Map([...s.slots].map(([k, v]) => [k, { ...v }])),
  records: new Map([...s.records].map(([k, v]) => [k, { ...v, parties: [...v.parties] }])),
})

/** Validate a push batch for `userId`. Returns the projection updates to persist. Throws ForbiddenEvent. */
export const authorizeGroupPush = (initial: GroupState, batch: readonly Ev[], userId: string, now = Date.now()) => {
  const s = cloneState(initial)
  const ops: Op[] = []
  const mySlot = () => [...s.slots.values()].find((x) => x.userId === userId && !x.removed)
  const me = () => mySlot()?.memberId ?? fail('You are not a member of this group')
  const live = (memberId: unknown) => {
    const slot = typeof memberId === 'string' ? s.slots.get(memberId) : undefined
    if (!slot || slot.removed) fail('Unknown member')
    return slot!
  }
  const asActor = (a: Record<string, unknown>) => {
    const m = me()
    if (a.actor !== m) fail('Events must be authored by your own member')
    return m
  }
  const canTouch = (rec: GroupRecord, m: string) => rec.createdBy === m || rec.parties.includes(m) || s.creatorMemberId === m
  const putSlot = (slot: Slot) => {
    s.slots.set(slot.memberId, slot)
    ops.push({ type: 'slot', slot: { ...slot } })
  }
  const putRecord = (rec: GroupRecord) => {
    s.records.set(rec.id, rec)
    ops.push({ type: 'record', record: { ...rec, parties: [...rec.parties] } })
  }

  /** `formerParties`: members already in this expense may stay even if they have since left. */
  const expense = (a: Record<string, unknown>, formerParties: string[] = []) => {
    const member = (id: unknown) => (typeof id === 'string' && formerParties.includes(id) && s.slots.has(id) ? s.slots.get(id)! : live(id))
    str(a.id, 'id', 64)
    str(a.description, 'description', 200, 0)
    const amount = minor(a.amount, 'amount')
    if (typeof a.currency !== 'string' || !/^[A-Z]{3}$/.test(a.currency)) fail('Invalid currency')
    str(a.category, 'category', 40)
    time(a.spentAt, now + 365 * 864e5)
    time(a.at, now)
    optStr(a.note, 'note', 1000)
    optStr(a.merchantKey, 'merchantKey', 120)
    optStr(a.sourceTxnId, 'sourceTxnId', 120)
    if (!['equal', 'exact', 'percent', 'shares'].includes(a.splitType as string)) fail('Invalid split type')
    const payers = a.payers as { memberId: string; amount: number }[]
    const shares = a.shares as { memberId: string; amount: number }[]
    if (!Array.isArray(payers) || !Array.isArray(shares) || payers.length === 0 || shares.length === 0 || payers.length > 50 || shares.length > 200) fail('Expense needs payers and shares')
    let paid = 0
    let owed = 0
    for (const p of payers) {
      member(p.memberId)
      if (!Number.isSafeInteger(p.amount) || p.amount < 0) fail('Invalid payer amount')
      paid += p.amount
    }
    for (const p of shares) {
      member(p.memberId)
      if (!Number.isSafeInteger(p.amount) || p.amount < 0) fail('Invalid share amount')
      owed += p.amount
    }
    if (paid !== amount || owed !== amount) fail('Expense totals do not add up')
    return [...new Set([...payers.map((p) => p.memberId), ...shares.map((p) => p.memberId)])]
  }

  for (const e of batch) {
    const a = (e.args ?? {}) as Record<string, unknown>
    switch (e.name) {
      case 'v1.GroupCreated': {
        const creator = a.creator as { memberId?: unknown; userId?: unknown; name?: unknown; upiVpa?: unknown } | undefined
        if (!creator || creator.userId !== userId) fail('Creator must be the pushing user')
        const memberId = str(creator!.memberId, 'memberId', 64)
        str(a.name, 'group name', 80)
        str(a.emoji, 'emoji', 16, 0)
        str(creator!.name, 'name', 60)
        vpa(creator!.upiVpa)
        if (typeof a.currency !== 'string' || !/^[A-Z]{3}$/.test(a.currency)) fail('Invalid currency')
        time(a.at, now)
        const existing = s.slots.get(memberId)
        const replay = s.creatorMemberId === memberId && existing?.userId === userId
        if (!replay && s.slots.size > 0) fail('Group already exists')
        s.creatorMemberId = memberId
        ops.push({ type: 'creator', memberId })
        putSlot({ memberId, userId, addedBy: memberId, removed: false })
        break
      }
      case 'v1.GroupUpdated': {
        asActor(a)
        optStr(a.name, 'group name', 80)
        optStr(a.emoji, 'emoji', 16)
        time(a.at, now)
        break
      }
      case 'v1.MemberAdded': {
        const memberId = str(a.memberId, 'memberId', 64)
        str(a.name, 'name', 60)
        vpa(a.upiVpa)
        time(a.at, now)
        // Joining as a new member (after redeeming an invite): one slot, for yourself only.
        if (a.userId === userId) {
          if (a.actor !== memberId) fail('Events must be authored by your own member')
          const existing = s.slots.get(memberId)
          if (existing?.userId === userId) break // replay
          if (existing) fail('Member already exists')
          if (mySlot()) fail('You already have a member in this group')
          putSlot({ memberId, userId, addedBy: memberId, removed: false })
          break
        }
        const m = asActor(a)
        if (a.userId !== null && a.userId !== undefined) fail('Members are added as placeholders; people join with an invite')
        const existing = s.slots.get(memberId)
        if (existing && !(existing.addedBy === m && existing.userId === null)) fail('Member already exists')
        if (!existing) putSlot({ memberId, userId: null, addedBy: m, removed: false })
        break
      }
      case 'v1.MemberClaimed': {
        if (a.userId !== userId) fail('You can only claim a member slot for yourself')
        const memberId = str(a.memberId, 'memberId', 64)
        str(a.name, 'name', 60)
        vpa(a.upiVpa)
        time(a.at, now)
        const slot = live(memberId)
        if (slot.userId === userId) break // replay
        if (slot.userId !== null) fail('That member is already taken')
        if (mySlot()) fail('You already have a member in this group')
        slot.userId = userId
        ops.push({ type: 'claim', memberId, userId })
        break
      }
      case 'v1.MemberUpdated': {
        const m = asActor(a)
        const target = live(a.memberId)
        optStr(a.name, 'name', 60)
        vpa(a.upiVpa)
        time(a.at, now)
        const allowed = target.memberId === m || (target.userId === null && (target.addedBy === m || s.creatorMemberId === m))
        if (!allowed) fail('You can only edit yourself or people you added')
        break
      }
      case 'v1.MemberRemoved': {
        const m = asActor(a)
        const memberId = str(a.memberId, 'memberId', 64)
        time(a.at, now)
        const target = s.slots.get(memberId) ?? fail('Unknown member')
        if (target.removed) break // replay
        if (target.memberId !== m && s.creatorMemberId !== m) fail('Only the group creator can remove members')
        putSlot({ ...target, removed: true })
        if (target.userId) ops.push({ type: 'revokeAccess', userId: target.userId })
        break
      }
      case 'v1.ExpenseAdded': {
        const m = asActor(a)
        const parties = expense(a)
        const existing = s.records.get(a.id as string)
        if (existing && existing.createdBy !== m) fail('Expense already exists')
        if (!existing) putRecord({ id: a.id as string, kind: 'expense', createdBy: m, parties, deleted: false })
        break
      }
      case 'v1.ExpenseUpdated': {
        const m = asActor(a)
        const rec = s.records.get(a.id as string)
        if (!rec || rec.kind !== 'expense' || rec.deleted) fail('Unknown expense')
        const parties = expense(a, rec!.parties)
        if (!canTouch(rec!, m)) fail('Only people in this expense can edit it')
        putRecord({ ...rec!, parties: [...new Set([...rec!.parties, ...parties])] })
        break
      }
      case 'v1.ExpenseDeleted': {
        const m = asActor(a)
        time(a.at, now)
        const rec = s.records.get(a.id as string)
        if (!rec || rec.kind !== 'expense') fail('Unknown expense')
        if (rec!.deleted) break // replay
        if (!canTouch(rec!, m)) fail('Only people in this expense can delete it')
        putRecord({ ...rec!, deleted: true })
        break
      }
      case 'v1.SettlementRecorded': {
        const m = asActor(a)
        str(a.id, 'id', 64)
        minor(a.amount, 'amount')
        if (typeof a.currency !== 'string' || !/^[A-Z]{3}$/.test(a.currency)) fail('Invalid currency')
        if (!['upi', 'cash', 'bank', 'other'].includes(a.method as string)) fail('Invalid method')
        optStr(a.note, 'note', 500)
        time(a.settledAt, now)
        time(a.at, now)
        const from = live(a.from).memberId
        const to = live(a.to).memberId
        if (from === to) fail('Invalid settlement')
        if (m !== from && m !== to) fail('You can only record payments you made or received')
        const existing = s.records.get(a.id as string)
        if (existing && existing.createdBy !== m) fail('Settlement already exists')
        if (!existing) putRecord({ id: a.id as string, kind: 'settlement', createdBy: m, parties: [from, to], deleted: false })
        break
      }
      case 'v1.SettlementDeleted': {
        const m = asActor(a)
        time(a.at, now)
        const rec = s.records.get(a.id as string)
        if (!rec || rec.kind !== 'settlement') fail('Unknown settlement')
        if (rec!.deleted) break
        if (!canTouch(rec!, m)) fail('Only the people in this payment can delete it')
        putRecord({ ...rec!, deleted: true })
        break
      }
      default:
        fail(`Unsupported event ${e.name}`)
    }
  }
  return { ops, state: s }
}

// ---- D1 persistence -------------------------------------------------------------------------

type DB = D1Database

export const loadGroupState = async (db: DB, groupId: string): Promise<GroupState> => {
  const [reg, slots, records] = await db.batch([
    db.prepare('SELECT creator_member_id FROM groups_registry WHERE id = ?').bind(groupId),
    db.prepare('SELECT member_id, user_id, added_by, removed FROM group_member_slots WHERE group_id = ?').bind(groupId),
    db.prepare('SELECT record_id, kind, created_by, parties, deleted FROM group_records WHERE group_id = ?').bind(groupId),
  ])
  const creator = (reg!.results[0] as { creator_member_id: string | null } | undefined)?.creator_member_id ?? null
  return {
    creatorMemberId: creator,
    slots: new Map(
      (slots!.results as { member_id: string; user_id: string | null; added_by: string | null; removed: number }[]).map((r) => [
        r.member_id,
        { memberId: r.member_id, userId: r.user_id, addedBy: r.added_by, removed: r.removed === 1 },
      ]),
    ),
    records: new Map(
      (records!.results as { record_id: string; kind: 'expense' | 'settlement'; created_by: string; parties: string; deleted: number }[]).map((r) => [
        r.record_id,
        { id: r.record_id, kind: r.kind, createdBy: r.created_by, parties: JSON.parse(r.parties) as string[], deleted: r.deleted === 1 },
      ]),
    ),
  }
}

/** Persist projection updates. Claims are conditional so two people can't take the same slot. */
export const applyOps = async (db: DB, groupId: string, ops: Op[]) => {
  for (const op of ops.filter((o) => o.type === 'claim')) {
    if (op.type !== 'claim') continue
    const res = await db
      .prepare('UPDATE group_member_slots SET user_id = ? WHERE group_id = ? AND member_id = ? AND removed = 0 AND (user_id IS NULL OR user_id = ?)')
      .bind(op.userId, groupId, op.memberId, op.userId)
      .run()
    if (res.meta.changes !== 1) throw new ForbiddenEvent('That member is already taken')
  }
  const stmts = ops.flatMap((op) => {
    switch (op.type) {
      case 'creator':
        return [db.prepare('UPDATE groups_registry SET creator_member_id = ? WHERE id = ? AND (creator_member_id IS NULL OR creator_member_id = ?)').bind(op.memberId, groupId, op.memberId)]
      case 'slot':
        return [
          db
            .prepare(
              'INSERT INTO group_member_slots (group_id, member_id, user_id, added_by, removed) VALUES (?, ?, ?, ?, ?) ON CONFLICT(group_id, member_id) DO UPDATE SET removed = MAX(group_member_slots.removed, excluded.removed)',
            )
            .bind(groupId, op.slot.memberId, op.slot.userId, op.slot.addedBy, op.slot.removed ? 1 : 0),
        ]
      case 'record':
        return [
          db
            .prepare(
              'INSERT INTO group_records (group_id, record_id, kind, created_by, parties, deleted) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(group_id, record_id) DO UPDATE SET parties = excluded.parties, deleted = MAX(group_records.deleted, excluded.deleted)',
            )
            .bind(groupId, op.record.id, op.record.kind, op.record.createdBy, JSON.stringify(op.record.parties), op.record.deleted ? 1 : 0),
        ]
      case 'revokeAccess':
        return [db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, op.userId)]
      default:
        return []
    }
  })
  if (stmts.length) await db.batch(stmts)
}
