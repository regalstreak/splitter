import { Events, makeSchema, Schema, SessionIdSymbol, State } from '@livestore/livestore'

/**
 * User store (`user-<userId>`): private to one user, synced across their devices.
 * Holds bank/card transactions (from mail or manual), budgets, category rules and the
 * list of groups this user belongs to (so the app knows which group stores to open).
 */

export const TxnStatus = Schema.Literals(['new', 'personal', 'split', 'ignored', 'settlement'])

export const userTables = {
  profile: State.SQLite.table({
    name: 'profile',
    columns: {
      id: State.SQLite.text({ primaryKey: true }), // always 'me'
      userId: State.SQLite.text({ default: '' }),
      name: State.SQLite.text({ default: '' }),
      upiVpa: State.SQLite.text({ nullable: true }),
      email: State.SQLite.text({ nullable: true }),
      currency: State.SQLite.text({ default: 'INR' }),
      updatedAt: State.SQLite.integer({ default: 0 }),
    },
  }),
  transactions: State.SQLite.table({
    name: 'transactions',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      source: State.SQLite.text({ default: 'manual' }), // 'gmail' | 'forward' | 'manual' | 'dev'
      amount: State.SQLite.integer({ default: 0 }),
      currency: State.SQLite.text({ default: 'INR' }),
      direction: State.SQLite.text({ default: 'debit' }),
      merchant: State.SQLite.text({ default: '' }),
      merchantKey: State.SQLite.text({ default: '' }),
      vpa: State.SQLite.text({ nullable: true }),
      isP2P: State.SQLite.boolean({ default: false }),
      category: State.SQLite.text({ default: 'other' }),
      accountLabel: State.SQLite.text({ default: '' }),
      channel: State.SQLite.text({ default: 'other' }),
      occurredAt: State.SQLite.integer({ default: 0 }),
      note: State.SQLite.text({ nullable: true }),
      status: State.SQLite.text({ default: 'new' }),
      groupId: State.SQLite.text({ nullable: true }),
      expenseId: State.SQLite.text({ nullable: true }),
      myShare: State.SQLite.integer({ nullable: true }),
      createdAt: State.SQLite.integer({ default: 0 }),
      updatedAt: State.SQLite.integer({ default: 0 }),
      deletedAt: State.SQLite.integer({ nullable: true }),
    },
    indexes: [
      { name: 'idx_txn_occurred', columns: ['occurredAt'] },
      { name: 'idx_txn_status', columns: ['status'] },
      { name: 'idx_txn_merchant', columns: ['merchantKey'] },
    ],
  }),
  budgets: State.SQLite.table({
    name: 'budgets',
    columns: {
      category: State.SQLite.text({ primaryKey: true }),
      amount: State.SQLite.integer({ default: 0 }),
      updatedAt: State.SQLite.integer({ default: 0 }),
    },
  }),
  rules: State.SQLite.table({
    name: 'category_rules',
    columns: {
      merchantKey: State.SQLite.text({ primaryKey: true }),
      category: State.SQLite.text(),
      createdAt: State.SQLite.integer({ default: 0 }),
    },
  }),
  groups: State.SQLite.table({
    name: 'my_groups',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      name: State.SQLite.text({ default: '' }),
      emoji: State.SQLite.text({ default: '👥' }),
      kind: State.SQLite.text({ default: 'friends' }),
      myMemberId: State.SQLite.text({ nullable: true }),
      joinedAt: State.SQLite.integer({ default: 0 }),
      leftAt: State.SQLite.integer({ nullable: true }),
    },
  }),
  /** Device-local UI preferences (not synced). */
  ui: State.SQLite.clientDocument({
    name: 'ui',
    schema: Schema.Struct({
      theme: Schema.Literals(['system', 'dark', 'light', 'oled']),
      hideAmounts: Schema.Boolean,
    }),
    default: { id: SessionIdSymbol, value: { theme: 'system', hideAmounts: false } },
  }),
}

const TxnFields = {
  id: Schema.String,
  source: Schema.String,
  amount: Schema.Number,
  currency: Schema.String,
  direction: Schema.Literals(['debit', 'credit']),
  merchant: Schema.String,
  merchantKey: Schema.String,
  vpa: Schema.NullOr(Schema.String),
  isP2P: Schema.Boolean,
  category: Schema.String,
  accountLabel: Schema.String,
  channel: Schema.String,
  occurredAt: Schema.Number,
  note: Schema.NullOr(Schema.String),
  at: Schema.Number,
}

export const userEvents = {
  profileSet: Events.synced({
    name: 'v1.ProfileSet',
    schema: Schema.Struct({
      userId: Schema.String,
      name: Schema.String,
      upiVpa: Schema.NullOr(Schema.String),
      email: Schema.NullOr(Schema.String),
      currency: Schema.String,
      at: Schema.Number,
    }),
  }),
  txnImported: Events.synced({ name: 'v1.TxnImported', schema: Schema.Struct(TxnFields) }),
  txnEdited: Events.synced({
    name: 'v1.TxnEdited',
    schema: Schema.Struct({
      id: Schema.String,
      merchant: Schema.optional(Schema.String),
      category: Schema.optional(Schema.String),
      note: Schema.optional(Schema.NullOr(Schema.String)),
      amount: Schema.optional(Schema.Number),
      occurredAt: Schema.optional(Schema.Number),
      at: Schema.Number,
    }),
  }),
  txnStatusSet: Events.synced({
    name: 'v1.TxnStatusSet',
    schema: Schema.Struct({ id: Schema.String, status: TxnStatus, at: Schema.Number }),
  }),
  txnSplit: Events.synced({
    name: 'v1.TxnSplit',
    schema: Schema.Struct({ id: Schema.String, groupId: Schema.String, expenseId: Schema.String, myShare: Schema.Number, at: Schema.Number }),
  }),
  txnUnsplit: Events.synced({ name: 'v1.TxnUnsplit', schema: Schema.Struct({ id: Schema.String, at: Schema.Number }) }),
  txnDeleted: Events.synced({ name: 'v1.TxnDeleted', schema: Schema.Struct({ id: Schema.String, at: Schema.Number }) }),
  budgetSet: Events.synced({
    name: 'v1.BudgetSet',
    schema: Schema.Struct({ category: Schema.String, amount: Schema.Number, at: Schema.Number }),
  }),
  budgetRemoved: Events.synced({ name: 'v1.BudgetRemoved', schema: Schema.Struct({ category: Schema.String }) }),
  ruleSet: Events.synced({
    name: 'v1.RuleSet',
    schema: Schema.Struct({ merchantKey: Schema.String, category: Schema.String, at: Schema.Number }),
  }),
  groupJoined: Events.synced({
    name: 'v1.GroupJoined',
    schema: Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      emoji: Schema.String,
      kind: Schema.String,
      myMemberId: Schema.NullOr(Schema.String),
      at: Schema.Number,
    }),
  }),
  groupCached: Events.synced({
    name: 'v1.GroupCached',
    schema: Schema.Struct({ id: Schema.String, name: Schema.String, emoji: Schema.String, myMemberId: Schema.NullOr(Schema.String) }),
  }),
  groupLeft: Events.synced({ name: 'v1.GroupLeft', schema: Schema.Struct({ id: Schema.String, at: Schema.Number }) }),
  uiSet: userTables.ui.set,
}

const t = userTables

const materializers = State.SQLite.materializers(userEvents, {
  'v1.ProfileSet': ({ userId, name, upiVpa, email, currency, at }) =>
    t.profile.insert({ id: 'me', userId, name, upiVpa, email, currency, updatedAt: at }).onConflict('id', 'replace'),
  'v1.TxnImported': (x, ctx) => {
    // user rules win over the parser's guess
    const rule = ctx.query(t.rules.where({ merchantKey: x.merchantKey }).first())
    return t.transactions
      .insert({
        id: x.id,
        source: x.source,
        amount: x.amount,
        currency: x.currency,
        direction: x.direction,
        merchant: x.merchant,
        merchantKey: x.merchantKey,
        vpa: x.vpa,
        isP2P: x.isP2P,
        category: rule?.category ?? x.category,
        accountLabel: x.accountLabel,
        channel: x.channel,
        occurredAt: x.occurredAt,
        note: x.note,
        status: 'new',
        groupId: null,
        expenseId: null,
        myShare: null,
        createdAt: x.at,
        updatedAt: x.at,
        deletedAt: null,
      })
      .onConflict('id', 'ignore')
  },
  'v1.TxnEdited': ({ id, at, ...patch }) => {
    const p: Record<string, unknown> = { updatedAt: at }
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) p[k] = v
    return t.transactions.update(p).where({ id })
  },
  'v1.TxnStatusSet': ({ id, status, at }) => {
    const p: Record<string, unknown> = { status, updatedAt: at }
    if (status !== 'split') Object.assign(p, { groupId: null, expenseId: null, myShare: null })
    return t.transactions.update(p).where({ id })
  },
  'v1.TxnSplit': ({ id, groupId, expenseId, myShare, at }) =>
    t.transactions.update({ status: 'split', groupId, expenseId, myShare, updatedAt: at }).where({ id }),
  'v1.TxnUnsplit': ({ id, at }) => t.transactions.update({ status: 'new', groupId: null, expenseId: null, myShare: null, updatedAt: at }).where({ id }),
  'v1.TxnDeleted': ({ id, at }) => t.transactions.update({ deletedAt: at, updatedAt: at }).where({ id }),
  'v1.BudgetSet': ({ category, amount, at }) => t.budgets.insert({ category, amount, updatedAt: at }).onConflict('category', 'replace'),
  'v1.BudgetRemoved': ({ category }) => t.budgets.delete().where({ category }),
  'v1.RuleSet': ({ merchantKey, category, at }) => [
    t.rules.insert({ merchantKey, category, createdAt: at }).onConflict('merchantKey', 'replace'),
    t.transactions.update({ category, updatedAt: at }).where({ merchantKey }),
  ],
  'v1.GroupJoined': ({ id, name, emoji, kind, myMemberId, at }) =>
    t.groups.insert({ id, name, emoji, kind, myMemberId, joinedAt: at, leftAt: null }).onConflict('id', 'replace'),
  'v1.GroupCached': ({ id, name, emoji, myMemberId }) => t.groups.update({ name, emoji, myMemberId }).where({ id }),
  'v1.GroupLeft': ({ id, at }) => t.groups.update({ leftAt: at }).where({ id }),
})

export const userSchema = makeSchema({
  events: userEvents,
  state: State.SQLite.makeState({ tables: userTables, materializers }),
})

export type Txn = typeof userTables.transactions.Type
export type MyGroup = typeof userTables.groups.Type
export type Budget = typeof userTables.budgets.Type
export type Profile = typeof userTables.profile.Type
