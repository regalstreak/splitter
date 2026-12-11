/**
 * The data engine. Each scope (a group, or one user's private data) is a set of JSON rows in D1.
 * Writes arrive as commands, are validated (group permissions in authz.ts), applied with the shared
 * rules in @splitter/schema, and stored together with a new scope version. Reads return the rows
 * changed since a version, a page at a time. No client sequencing: commands apply in arrival order.
 *
 * Scale: scopes grow for years, so nothing here reads a whole scope. A write loads the small tables
 * plus exactly the rows its commands touch (needsOf); lists read index ranges (`at`); balances are
 * running totals kept in the group's `ledger` row.
 */
import {
  applyCommand,
  atOf,
  Doc,
  ledgerFrom,
  needsOf,
  parseScope,
  SMALL_TABLES,
  type Command,
  type GroupExpense,
  type GroupInfo,
  type GroupMember,
  type GroupSettlement,
  type Row,
} from '@splitter/schema'

import { applyOps, authorizeGroupPush, ForbiddenEvent, type GroupRecord, type GroupState, type Op } from './authz.ts'
import type { Env } from './env.ts'

type Stored = { tbl: string; id: string; data: string | null }

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

const put = (doc: Doc, rows: Stored[]) => {
  for (const r of rows) {
    if (r.data === null) continue
    let t = doc.base.get(r.tbl)
    if (!t) doc.base.set(r.tbl, (t = new Map()))
    t.set(r.id, JSON.parse(r.data) as Row)
  }
}

export const currentVersion = async (env: Env, scope: string) =>
  (await env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM scope_versions WHERE scope = ?').bind(scope).first<{ v: number }>())?.v ?? 0

// ---- reads --------------------------------------------------------------------------------------

export type SyncCursor = { v: number; tbl: string; id: string }
export type SyncRow = { tbl: string; id: string; data: string | null; version: number }

/**
 * Rows changed since `since`, in (version, tbl, id) order, at most `limit`, continuing after
 * `after` (the last row of the previous page). The version is read first, so a page never claims
 * a version whose rows it hasn't covered.
 */
export const rowsPage = async (env: Env, scope: string, since: number, after: SyncCursor | null, limit: number) => {
  const [ver, rows] = await env.DB.batch([
    env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM scope_versions WHERE scope = ?').bind(scope),
    after
      ? env.DB.prepare(
          `SELECT tbl, id, data, version FROM scope_rows WHERE scope = ?1 AND version > ?2
             AND (version > ?3 OR (version = ?3 AND (tbl > ?4 OR (tbl = ?4 AND id > ?5))))
           ORDER BY version, tbl, id LIMIT ?6`,
        ).bind(scope, since, after.v, after.tbl, after.id, limit)
      : env.DB.prepare('SELECT tbl, id, data, version FROM scope_rows WHERE scope = ? AND version > ? ORDER BY version, tbl, id LIMIT ?').bind(scope, since, limit),
  ])
  const version = (ver!.results[0] as { v: number }).v
  const list = rows!.results as SyncRow[]
  const last = list[list.length - 1]
  return { version, rows: list, more: list.length === limit, cursor: last ? { v: last.version, tbl: last.tbl, id: last.id } : after }
}

/** Every row changed since `since` (old clients without paging). */
export const rowsSince = async (env: Env, scope: string, since: number) =>
  (
    await env.DB.prepare('SELECT tbl, id, data, version FROM scope_rows WHERE scope = ? AND version > ?')
      .bind(scope, since)
      .all<SyncRow>()
  ).results

/** Rows by id (missing / deleted ones are left out). */
export const getRows = async <T extends Row = Row>(env: Env, scope: string, tbl: string, ids: string[]): Promise<T[]> => {
  const out: T[] = []
  for (const part of chunk([...new Set(ids)], 90)) {
    const r = await env.DB.prepare(`SELECT data FROM scope_rows WHERE scope = ? AND tbl = ? AND data IS NOT NULL AND id IN (${part.map(() => '?').join(',')})`)
      .bind(scope, tbl, ...part)
      .all<{ data: string }>()
    for (const x of r.results) out.push(JSON.parse(x.data) as T)
  }
  return out
}

/** Rows of a table by time, newest first, within [from, to). */
export const rangeRows = async <T extends Row = Row>(
  env: Env,
  scope: string,
  tbl: string,
  opts: { from?: number; to?: number; limit?: number; offset?: number } = {},
): Promise<T[]> => {
  const r = await env.DB.prepare(
    'SELECT data FROM scope_rows WHERE scope = ? AND tbl = ? AND data IS NOT NULL AND at >= ? AND at < ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?',
  )
    .bind(scope, tbl, opts.from ?? -1e15, opts.to ?? 1e15, opts.limit ?? 100, opts.offset ?? 0)
    .all<{ data: string }>()
  return r.results.map((x) => JSON.parse(x.data) as T)
}

/** The small tables of a scope (info, members, ledger / profile, budgets, rules, groups). */
export const smallTables = async (env: Env, scope: string): Promise<Doc> => {
  const p = parseScope(scope)
  if (!p) throw new Error('Unknown scope')
  const tables = SMALL_TABLES[p.kind]
  const r = await env.DB.prepare(`SELECT tbl, id, data FROM scope_rows WHERE scope = ? AND tbl IN (${tables.map(() => '?').join(',')})`)
    .bind(scope, ...tables)
    .all<Stored>()
  const doc = new Doc()
  put(doc, r.results)
  return doc
}

/** State needed to apply `commands`: small tables + the rows they touch, at one version. */
const loadFor = async (env: Env, scope: string, kind: 'group' | 'user', commands: Command[]) => {
  const need = needsOf(kind, commands)
  const tables = SMALL_TABLES[kind]
  const byTbl = new Map<string, string[]>()
  for (const k of need.keys) byTbl.set(k.tbl, [...(byTbl.get(k.tbl) ?? []), k.id])
  const stmts = [
    env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM scope_versions WHERE scope = ?').bind(scope),
    env.DB.prepare(`SELECT tbl, id, data FROM scope_rows WHERE scope = ? AND tbl IN (${tables.map(() => '?').join(',')})`).bind(scope, ...tables),
    ...[...byTbl].flatMap(([tbl, ids]) =>
      chunk(ids, 90).map((part) =>
        env.DB.prepare(`SELECT tbl, id, data FROM scope_rows WHERE scope = ? AND tbl = ? AND id IN (${part.map(() => '?').join(',')})`).bind(scope, tbl, ...part),
      ),
    ),
    ...need.merchants.map((m) =>
      env.DB.prepare(`SELECT tbl, id, data FROM scope_rows WHERE scope = ? AND tbl = 'transactions' AND json_extract(data, '$.merchantKey') = ?`).bind(scope, m),
    ),
    ...chunk(
      commands.map((c) => c.id),
      90,
    ).map((part) => env.DB.prepare(`SELECT id FROM applied_commands WHERE scope = ? AND id IN (${part.map(() => '?').join(',')})`).bind(scope, ...part)),
  ]
  const res = await env.DB.batch(stmts)
  const version = (res[0]!.results[0] as { v: number }).v
  const doc = new Doc()
  const seen = new Set<string>()
  const idQueries = Math.ceil(commands.length / 90)
  res.forEach((r, i) => {
    if (i === 0) return
    if (i >= res.length - idQueries) for (const x of r.results as { id: string }[]) seen.add(x.id)
    else put(doc, r.results as Stored[])
  })
  return { version, doc, seen }
}

/** Running balances for a group that predates them: built once from its rows. */
const ensureLedger = async (env: Env, scope: string, doc: Doc, version: number) => {
  if (version === 0 || doc.get('ledger', 'sum')) return
  const r = await env.DB.prepare(
    `SELECT tbl, data FROM scope_rows WHERE scope = ? AND tbl IN ('expenses', 'settlements') AND data IS NOT NULL`,
  )
    .bind(scope)
    .all<{ tbl: string; data: string }>()
  const expenses: GroupExpense[] = []
  const settlements: GroupSettlement[] = []
  for (const x of r.results) (x.tbl === 'expenses' ? expenses : settlements).push(JSON.parse(x.data))
  const last = await env.DB.prepare(`SELECT MAX(at) AS at FROM scope_rows WHERE scope = ? AND tbl = 'activity'`).bind(scope).first<{ at: number | null }>()
  doc.put('ledger', 'sum', ledgerFrom(expenses, settlements, last?.at ?? 0))
}

// ---- writes -------------------------------------------------------------------------------------

/** The permission model's view of a group (authz.ts), from the loaded rows. */
export const authStateOf = (d: Doc): GroupState => {
  const info = d.all<GroupInfo>('info')[0]
  return {
    creatorMemberId: info?.createdBy ?? null,
    slots: new Map(
      d.all<GroupMember>('members').map((m) => [m.id, { memberId: m.id, userId: m.userId, addedBy: m.addedBy || null, removed: m.removedAt !== null }]),
    ),
    // only the expenses / settlements loaded for this write: exactly the ones its commands touch
    records: new Map<string, GroupRecord>([
      ...d.all<GroupExpense>('expenses').map((e): [string, GroupRecord] => [
        e.id,
        {
          id: e.id,
          kind: 'expense',
          createdBy: e.createdBy,
          parties: [...new Set([...(e.payers ?? []).map((p) => p.memberId), ...(e.shares ?? []).map((s) => s.memberId)])],
          deleted: e.deletedAt !== null,
        },
      ]),
      ...d.all<GroupSettlement>('settlements').map((s): [string, GroupRecord] => [
        s.id,
        { id: s.id, kind: 'settlement', createdBy: s.createdBy, parties: [s.fromMember, s.toMember], deleted: s.deletedAt !== null },
      ]),
    ]),
  }
}

const USER_COMMANDS = new Set([
  'v1.ProfileSet',
  'v1.TxnImported',
  'v1.TxnEdited',
  'v1.TxnStatusSet',
  'v1.TxnSplit',
  'v1.TxnUnsplit',
  'v1.TxnDeleted',
  'v1.BudgetSet',
  'v1.BudgetRemoved',
  'v1.RuleSet',
  'v1.GroupJoined',
  'v1.GroupCached',
  'v1.GroupLeft',
])

export type CommandResult = { id: string; ok: true } | { id: string; ok: false; error: string }

export type CommitOutcome = {
  version: number
  results: CommandResult[]
  /** commands that changed state this time (not duplicates or rejections) */
  applied: Command[]
  /** small tables + touched rows after the commit */
  doc: Doc
}

/**
 * Apply commands to a scope as `userId` (or `trusted` for replaying history: no permission checks).
 * Each command is accepted or rejected on its own; accepted ones are stored atomically.
 */
export const commit = async (env: Env, scope: string, userId: string, commands: Command[], opts: { trusted?: boolean } = {}): Promise<CommitOutcome> => {
  const parsed = parseScope(scope)
  if (!parsed) throw new Error('Unknown scope')
  for (let attempt = 0; ; attempt++) {
    const { version, doc: work, seen } = await loadFor(env, scope, parsed.kind, commands)
    if (parsed.kind === 'group') await ensureLedger(env, scope, work, version)
    const results: CommandResult[] = []
    const applied: Command[] = []
    const ops: Op[] = []
    for (const cmd of commands) {
      if (seen.has(cmd.id)) {
        results.push({ id: cmd.id, ok: true })
        continue
      }
      seen.add(cmd.id)
      try {
        if (parsed.kind === 'group') {
          if (!opts.trusted) ops.push(...authorizeGroupPush(authStateOf(work), [cmd], userId).ops)
        } else if (!opts.trusted && !USER_COMMANDS.has(cmd.name)) throw new ForbiddenEvent(`Unsupported command ${cmd.name}`)
        applyCommand(parsed.kind, work, cmd.name, cmd.args)
        results.push({ id: cmd.id, ok: true })
        applied.push(cmd)
      } catch (e) {
        if (!(e instanceof ForbiddenEvent)) throw e
        results.push({ id: cmd.id, ok: false, error: e.message })
      }
    }
    if (applied.length === 0) return { version, results, applied, doc: work }

    const next = version + 1
    const changes = work.changes().map((c) => ({ tbl: c.tbl, id: c.id, data: c.row === null ? null : JSON.stringify(c.row), at: atOf(c.tbl, c.row) }))
    const stmts = [
      // the lock: fails (primary key) if someone else committed `next` first
      env.DB.prepare('INSERT INTO scope_versions (scope, version, at) VALUES (?, ?, ?)').bind(scope, next, Date.now()),
      ...chunk(changes, 400).map((part) =>
        env.DB.prepare(
          `INSERT INTO scope_rows (scope, tbl, id, data, version, at)
           SELECT ?1, json_extract(value, '$.tbl'), json_extract(value, '$.id'), json_extract(value, '$.data'), ?2, json_extract(value, '$.at') FROM json_each(?3) WHERE true
           ON CONFLICT (scope, tbl, id) DO UPDATE SET data = excluded.data, version = excluded.version, at = excluded.at`,
        ).bind(scope, next, JSON.stringify(part)),
      ),
      ...chunk(
        applied.map((c) => c.id),
        400,
      ).map((part) =>
        env.DB.prepare(`INSERT OR IGNORE INTO applied_commands (scope, id, version) SELECT ?1, value, ?2 FROM json_each(?3)`).bind(scope, next, JSON.stringify(part)),
      ),
    ]
    try {
      await env.DB.batch(stmts)
    } catch (e) {
      // lost the race to another writer: reload and redo, after a short random pause
      if (attempt < 40 && /UNIQUE|PRIMARY KEY|constraint/i.test(String((e as Error).message))) {
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * Math.min(attempt + 1, 5)))
        continue
      }
      throw e
    }
    work.commit()
    if (parsed.kind === 'group' && ops.length) await applyOps(env.DB, parsed.id, ops).catch((e) => console.error('group projection update failed', e))
    return { version: next, results, applied, doc: work }
  }
}

/** Build running balances for groups that predate them (one version each). Returns scopes done. */
export const backfillLedgers = async (env: Env, offset: number, limit: number) => {
  const scopes = (
    await env.DB.prepare(`SELECT DISTINCT scope FROM scope_versions WHERE scope LIKE 'g:%' ORDER BY scope LIMIT ? OFFSET ?`).bind(limit, offset).all<{ scope: string }>()
  ).results.map((r) => r.scope)
  const done: { scope: string; built: boolean }[] = []
  for (const scope of scopes) {
    let built = false
    for (let attempt = 0; ; attempt++) {
      // (re)checked on every attempt: a concurrent write builds it too
      if (await env.DB.prepare(`SELECT 1 AS x FROM scope_rows WHERE scope = ? AND tbl = 'ledger' AND id = 'sum'`).bind(scope).first()) break
      const version = await currentVersion(env, scope)
      const doc = new Doc()
      await ensureLedger(env, scope, doc, version)
      const row = doc.get('ledger', 'sum')!
      try {
        await env.DB.batch([
          env.DB.prepare('INSERT INTO scope_versions (scope, version, at) VALUES (?, ?, ?)').bind(scope, version + 1, Date.now()),
          env.DB.prepare(`INSERT INTO scope_rows (scope, tbl, id, data, version, at) VALUES (?, 'ledger', 'sum', ?, ?, 0)
                          ON CONFLICT (scope, tbl, id) DO UPDATE SET data = excluded.data, version = excluded.version`).bind(scope, JSON.stringify(row), version + 1),
        ])
        built = true
        break
      } catch (e) {
        if (attempt < 10 && /UNIQUE|PRIMARY KEY|constraint/i.test(String((e as Error).message))) continue
        throw e
      }
    }
    done.push({ scope, built })
  }
  return { scopes: done, next: scopes.length === limit ? offset + limit : null }
}
