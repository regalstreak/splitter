import { Events, makeSchema, Schema, State } from '@livestore/livestore'

/**
 * Group store (`group-<groupId>`): shared by every member of a group.
 * All money is integer minor units. Every event carries the acting member and a timestamp,
 * which also drives the activity feed.
 *
 * Materializers must never throw on incoming events (that would wedge sync), so they are
 * written defensively: upserts instead of inserts, updates that may affect zero rows, etc.
 * Validation happens before commit (app) and in the sync backend (server `onPush`).
 */

const Allocation = Schema.Struct({ memberId: Schema.String, amount: Schema.Number })
const ShareAllocation = Schema.Struct({ memberId: Schema.String, amount: Schema.Number, weight: Schema.NullOr(Schema.Number) })

export const GroupKind = Schema.Literals(['home', 'trip', 'couple', 'friends', 'other'])
export const SplitTypeSchema = Schema.Literals(['equal', 'exact', 'percent', 'shares'])

export const groupTables = {
  info: State.SQLite.table({
    name: 'group_info',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      name: State.SQLite.text({ default: '' }),
      emoji: State.SQLite.text({ default: '👥' }),
      kind: State.SQLite.text({ default: 'friends' }),
      currency: State.SQLite.text({ default: 'INR' }),
      simplifyDebts: State.SQLite.boolean({ default: true }),
      createdBy: State.SQLite.text({ default: '' }),
      createdAt: State.SQLite.integer({ default: 0 }),
      updatedAt: State.SQLite.integer({ default: 0 }),
    },
  }),
  members: State.SQLite.table({
    name: 'members',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      name: State.SQLite.text({ default: '' }),
      userId: State.SQLite.text({ nullable: true }),
      upiVpa: State.SQLite.text({ nullable: true }),
      addedBy: State.SQLite.text({ default: '' }),
      addedAt: State.SQLite.integer({ default: 0 }),
      removedAt: State.SQLite.integer({ nullable: true }),
    },
    indexes: [{ name: 'idx_members_user', columns: ['userId'] }],
  }),
  expenses: State.SQLite.table({
    name: 'expenses',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      description: State.SQLite.text({ default: '' }),
      amount: State.SQLite.integer({ default: 0 }),
      currency: State.SQLite.text({ default: 'INR' }),
      category: State.SQLite.text({ default: 'other' }),
      spentAt: State.SQLite.integer({ default: 0 }),
      splitType: State.SQLite.text({ default: 'equal' }),
      note: State.SQLite.text({ nullable: true }),
      merchantKey: State.SQLite.text({ nullable: true }),
      sourceTxnId: State.SQLite.text({ nullable: true }),
      createdBy: State.SQLite.text({ default: '' }),
      createdAt: State.SQLite.integer({ default: 0 }),
      updatedBy: State.SQLite.text({ default: '' }),
      updatedAt: State.SQLite.integer({ default: 0 }),
      deletedAt: State.SQLite.integer({ nullable: true }),
    },
    indexes: [{ name: 'idx_expenses_spent', columns: ['spentAt'] }],
  }),
  /** One row per payer and per participant of an expense. */
  splits: State.SQLite.table({
    name: 'expense_splits',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      expenseId: State.SQLite.text(),
      memberId: State.SQLite.text(),
      role: State.SQLite.text(), // 'payer' | 'share'
      amount: State.SQLite.integer({ default: 0 }),
      weight: State.SQLite.real({ nullable: true }),
    },
    indexes: [
      { name: 'idx_splits_expense', columns: ['expenseId'] },
      { name: 'idx_splits_member', columns: ['memberId'] },
    ],
  }),
  settlements: State.SQLite.table({
    name: 'settlements',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      fromMember: State.SQLite.text(),
      toMember: State.SQLite.text(),
      amount: State.SQLite.integer({ default: 0 }),
      currency: State.SQLite.text({ default: 'INR' }),
      method: State.SQLite.text({ default: 'cash' }),
      note: State.SQLite.text({ nullable: true }),
      settledAt: State.SQLite.integer({ default: 0 }),
      createdBy: State.SQLite.text({ default: '' }),
      createdAt: State.SQLite.integer({ default: 0 }),
      deletedAt: State.SQLite.integer({ nullable: true }),
    },
  }),
  activity: State.SQLite.table({
    name: 'activity',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      kind: State.SQLite.text(),
      actor: State.SQLite.text({ default: '' }),
      subjectId: State.SQLite.text({ default: '' }),
      title: State.SQLite.text({ default: '' }),
      amount: State.SQLite.integer({ nullable: true }),
      at: State.SQLite.integer({ default: 0 }),
    },
    indexes: [{ name: 'idx_activity_at', columns: ['at'] }],
  }),
}

const ExpenseFields = {
  id: Schema.String,
  description: Schema.String,
  amount: Schema.Number,
  currency: Schema.String,
  category: Schema.String,
  spentAt: Schema.Number,
  splitType: SplitTypeSchema,
  note: Schema.NullOr(Schema.String),
  payers: Schema.Array(Allocation),
  shares: Schema.Array(ShareAllocation),
  merchantKey: Schema.NullOr(Schema.String),
  sourceTxnId: Schema.NullOr(Schema.String),
  actor: Schema.String,
  at: Schema.Number,
}

export const groupEvents = {
  groupCreated: Events.synced({
    name: 'v1.GroupCreated',
    schema: Schema.Struct({
      groupId: Schema.String,
      name: Schema.String,
      emoji: Schema.String,
      kind: GroupKind,
      currency: Schema.String,
      creator: Schema.Struct({ memberId: Schema.String, name: Schema.String, userId: Schema.String, upiVpa: Schema.NullOr(Schema.String) }),
      at: Schema.Number,
    }),
  }),
  groupUpdated: Events.synced({
    name: 'v1.GroupUpdated',
    schema: Schema.Struct({
      name: Schema.optional(Schema.String),
      emoji: Schema.optional(Schema.String),
      kind: Schema.optional(GroupKind),
      simplifyDebts: Schema.optional(Schema.Boolean),
      actor: Schema.String,
      at: Schema.Number,
    }),
  }),
  memberAdded: Events.synced({
    name: 'v1.MemberAdded',
    schema: Schema.Struct({
      memberId: Schema.String,
      name: Schema.String,
      userId: Schema.NullOr(Schema.String),
      upiVpa: Schema.NullOr(Schema.String),
      actor: Schema.String,
      at: Schema.Number,
    }),
  }),
  /** A user who joined via invite link takes over a placeholder member (keeps its history). */
  memberClaimed: Events.synced({
    name: 'v1.MemberClaimed',
    schema: Schema.Struct({
      memberId: Schema.String,
      userId: Schema.String,
      name: Schema.String,
      upiVpa: Schema.NullOr(Schema.String),
      at: Schema.Number,
    }),
  }),
  memberUpdated: Events.synced({
    name: 'v1.MemberUpdated',
    schema: Schema.Struct({
      memberId: Schema.String,
      name: Schema.optional(Schema.String),
      upiVpa: Schema.optional(Schema.NullOr(Schema.String)),
      actor: Schema.String,
      at: Schema.Number,
    }),
  }),
  memberRemoved: Events.synced({
    name: 'v1.MemberRemoved',
    schema: Schema.Struct({ memberId: Schema.String, actor: Schema.String, at: Schema.Number }),
  }),
  expenseAdded: Events.synced({ name: 'v1.ExpenseAdded', schema: Schema.Struct(ExpenseFields) }),
  expenseUpdated: Events.synced({ name: 'v1.ExpenseUpdated', schema: Schema.Struct(ExpenseFields) }),
  expenseDeleted: Events.synced({
    name: 'v1.ExpenseDeleted',
    schema: Schema.Struct({ id: Schema.String, actor: Schema.String, at: Schema.Number }),
  }),
  settlementRecorded: Events.synced({
    name: 'v1.SettlementRecorded',
    schema: Schema.Struct({
      id: Schema.String,
      from: Schema.String,
      to: Schema.String,
      amount: Schema.Number,
      currency: Schema.String,
      method: Schema.Literals(['upi', 'cash', 'bank', 'other']),
      note: Schema.NullOr(Schema.String),
      settledAt: Schema.Number,
      actor: Schema.String,
      at: Schema.Number,
    }),
  }),
  settlementDeleted: Events.synced({
    name: 'v1.SettlementDeleted',
    schema: Schema.Struct({ id: Schema.String, actor: Schema.String, at: Schema.Number }),
  }),
}

type ExpenseArgs = {
  id: string
  description: string
  amount: number
  currency: string
  category: string
  spentAt: number
  splitType: string
  note: string | null
  payers: readonly { memberId: string; amount: number }[]
  shares: readonly { memberId: string; amount: number; weight: number | null }[]
  merchantKey: string | null
  sourceTxnId: string | null
  actor: string
  at: number
}

const t = groupTables

const writeSplits = (e: ExpenseArgs) => [
  t.splits.delete().where({ expenseId: e.id }),
  ...e.payers.map((p) =>
    t.splits.insert({ id: `${e.id}:p:${p.memberId}`, expenseId: e.id, memberId: p.memberId, role: 'payer', amount: p.amount, weight: null }).onConflict('id', 'replace'),
  ),
  ...e.shares.map((s) =>
    t.splits.insert({ id: `${e.id}:s:${s.memberId}`, expenseId: e.id, memberId: s.memberId, role: 'share', amount: s.amount, weight: s.weight }).onConflict('id', 'replace'),
  ),
]

const activity = (id: string, kind: string, actor: string, subjectId: string, title: string, amount: number | null, at: number) =>
  t.activity.insert({ id, kind, actor, subjectId, title, amount, at }).onConflict('id', 'replace')

const materializers = State.SQLite.materializers(groupEvents, {
  'v1.GroupCreated': ({ groupId, name, emoji, kind, currency, creator, at }) => [
    t.info.insert({ id: groupId, name, emoji, kind, currency, simplifyDebts: true, createdBy: creator.memberId, createdAt: at, updatedAt: at }).onConflict('id', 'replace'),
    t.members
      .insert({ id: creator.memberId, name: creator.name, userId: creator.userId, upiVpa: creator.upiVpa, addedBy: creator.memberId, addedAt: at, removedAt: null })
      .onConflict('id', 'replace'),
    activity(`group:${groupId}`, 'group_created', creator.memberId, groupId, name, null, at),
  ],
  'v1.GroupUpdated': ({ name, emoji, kind, simplifyDebts, actor, at }) => {
    const patch: Record<string, unknown> = { updatedAt: at }
    if (name !== undefined) patch.name = name
    if (emoji !== undefined) patch.emoji = emoji
    if (kind !== undefined) patch.kind = kind
    if (simplifyDebts !== undefined) patch.simplifyDebts = simplifyDebts
    return [t.info.update(patch), activity(`group-upd:${at}:${actor}`, 'group_updated', actor, '', name ?? '', null, at)]
  },
  'v1.MemberAdded': ({ memberId, name, userId, upiVpa, actor, at }) => [
    t.members.insert({ id: memberId, name, userId, upiVpa, addedBy: actor, addedAt: at, removedAt: null }).onConflict('id', 'replace'),
    activity(`member:${memberId}`, 'member_added', actor, memberId, name, null, at),
  ],
  'v1.MemberClaimed': ({ memberId, userId, name, upiVpa, at }) => [
    t.members.update({ userId, name, upiVpa }).where({ id: memberId }),
    activity(`member-claim:${memberId}`, 'member_joined', memberId, memberId, name, null, at),
  ],
  'v1.MemberUpdated': ({ memberId, name, upiVpa }) => {
    const patch: Record<string, unknown> = {}
    if (name !== undefined) patch.name = name
    if (upiVpa !== undefined) patch.upiVpa = upiVpa
    return Object.keys(patch).length ? t.members.update(patch).where({ id: memberId }) : []
  },
  'v1.MemberRemoved': ({ memberId, actor, at }) => [
    t.members.update({ removedAt: at }).where({ id: memberId }),
    activity(`member-rm:${memberId}:${at}`, 'member_removed', actor, memberId, '', null, at),
  ],
  'v1.ExpenseAdded': (e) => [
    t.expenses
      .insert({
        id: e.id,
        description: e.description,
        amount: e.amount,
        currency: e.currency,
        category: e.category,
        spentAt: e.spentAt,
        splitType: e.splitType,
        note: e.note,
        merchantKey: e.merchantKey,
        sourceTxnId: e.sourceTxnId,
        createdBy: e.actor,
        createdAt: e.at,
        updatedBy: e.actor,
        updatedAt: e.at,
        deletedAt: null,
      })
      .onConflict('id', 'replace'),
    ...writeSplits(e),
    activity(`exp:${e.id}`, 'expense_added', e.actor, e.id, e.description, e.amount, e.at),
  ],
  'v1.ExpenseUpdated': (e) => [
    t.expenses
      .update({
        description: e.description,
        amount: e.amount,
        currency: e.currency,
        category: e.category,
        spentAt: e.spentAt,
        splitType: e.splitType,
        note: e.note,
        merchantKey: e.merchantKey,
        updatedBy: e.actor,
        updatedAt: e.at,
      })
      .where({ id: e.id }),
    ...writeSplits(e),
    activity(`exp-upd:${e.id}:${e.at}`, 'expense_updated', e.actor, e.id, e.description, e.amount, e.at),
  ],
  'v1.ExpenseDeleted': ({ id, actor, at }, ctx) => {
    const existing = ctx.query(t.expenses.where({ id }).first())
    return [
      t.expenses.update({ deletedAt: at, updatedBy: actor, updatedAt: at }).where({ id }),
      activity(`exp-del:${id}`, 'expense_deleted', actor, id, existing?.description ?? '', existing?.amount ?? null, at),
    ]
  },
  'v1.SettlementRecorded': (s) => [
    t.settlements
      .insert({
        id: s.id,
        fromMember: s.from,
        toMember: s.to,
        amount: s.amount,
        currency: s.currency,
        method: s.method,
        note: s.note,
        settledAt: s.settledAt,
        createdBy: s.actor,
        createdAt: s.at,
        deletedAt: null,
      })
      .onConflict('id', 'replace'),
    activity(`settle:${s.id}`, 'settlement', s.actor, s.id, `${s.from}→${s.to}`, s.amount, s.at),
  ],
  'v1.SettlementDeleted': ({ id, actor, at }) => [
    t.settlements.update({ deletedAt: at }).where({ id }),
    activity(`settle-del:${id}`, 'settlement_deleted', actor, id, '', null, at),
  ],
})

export const groupSchema = makeSchema({
  events: groupEvents,
  state: State.SQLite.makeState({ tables: groupTables, materializers }),
})

export type GroupMember = typeof groupTables.members.Type
export type GroupExpense = typeof groupTables.expenses.Type
export type GroupSplitRow = typeof groupTables.splits.Type
export type GroupSettlement = typeof groupTables.settlements.Type
export type GroupInfo = typeof groupTables.info.Type
export type GroupActivity = typeof groupTables.activity.Type
