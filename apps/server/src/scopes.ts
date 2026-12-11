/**
 * The data engine. Each scope (a group, or one user's private data) is a set of JSON rows in D1.
 * Writes arrive as commands, are validated (group permissions in authz.ts), applied with the shared
 * rules in @splitter/schema, and stored together with a new scope version. Reads return the rows
 * changed since a version. No client sequencing: the server applies commands in arrival order.
 */
import { applyCommand, Doc, type Command, type GroupExpense, type GroupMember, type GroupSettlement, type GroupInfo, parseScope } from '@splitter/schema'

import { applyOps, authorizeGroupPush, ForbiddenEvent, type GroupRecord, type GroupState, type Op } from './authz.ts'
import type { Env } from './env.ts'

type Loaded = { version: number; doc: Doc }

/** Per-isolate cache of scope state; refreshed with only the rows newer than its version. */
const cache = new Map<string, Loaded>()
const CACHE_MAX = 300

const remember = (scope: string, l: Loaded) => {
  cache.delete(scope)
  cache.set(scope, l)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
}

export const currentVersion = async (env: Env, scope: string) =>
  (await env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM scope_versions WHERE scope = ?').bind(scope).first<{ v: number }>())?.v ?? 0

/** Rows newer than `since`, as stored (data null = deleted). */
export const rowsSince = async (env: Env, scope: string, since: number) =>
  (
    await env.DB.prepare('SELECT tbl, id, data, version FROM scope_rows WHERE scope = ? AND version > ?')
      .bind(scope, since)
      .all<{ tbl: string; id: string; data: string | null; version: number }>()
  ).results

/** Current state of a scope (shared, read-only: fork before changing). */
export const loadScope = async (env: Env, scope: string): Promise<Loaded> => {
  const cached = cache.get(scope)
  const since = cached?.version ?? 0
  const [ver, rows] = await env.DB.batch([
    env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM scope_versions WHERE scope = ?').bind(scope),
    env.DB.prepare('SELECT tbl, id, data FROM scope_rows WHERE scope = ? AND version > ?').bind(scope, since),
  ])
  const version = (ver!.results[0] as { v: number }).v
  if (cached && version === cached.version) return cached
  const doc = cached ? cached.doc.fork() : new Doc()
  for (const r of rows!.results as { tbl: string; id: string; data: string | null }[]) {
    let t = doc.base.get(r.tbl)
    if (!t) doc.base.set(r.tbl, (t = new Map()))
    if (r.data === null) t.delete(r.id)
    else t.set(r.id, JSON.parse(r.data))
  }
  const loaded = { version, doc }
  remember(scope, loaded)
  return loaded
}

/** The permission model's view of a group (authz.ts), from its rows. */
export const authStateOf = (d: Doc): GroupState => {
  const info = d.all<GroupInfo>('info')[0]
  return {
    creatorMemberId: info?.createdBy ?? null,
    slots: new Map(
      d.all<GroupMember>('members').map((m) => [m.id, { memberId: m.id, userId: m.userId, addedBy: m.addedBy || null, removed: m.removedAt !== null }]),
    ),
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
  /** state after the commit */
  doc: Doc
}

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

/**
 * Apply commands to a scope as `userId` (or `trusted` for replaying history: no permission checks).
 * Each command is accepted or rejected on its own; accepted ones are stored atomically.
 */
export const commit = async (env: Env, scope: string, userId: string, commands: Command[], opts: { trusted?: boolean } = {}): Promise<CommitOutcome> => {
  const parsed = parseScope(scope)
  if (!parsed) throw new Error('Unknown scope')
  for (let attempt = 0; ; attempt++) {
    const { version, doc } = await loadScope(env, scope)
    const ids = commands.map((c) => c.id)
    const seen = new Set<string>()
    for (const part of chunk(ids, 90)) {
      const r = await env.DB.prepare(`SELECT id FROM applied_commands WHERE scope = ? AND id IN (${part.map(() => '?').join(',')})`)
        .bind(scope, ...part)
        .all<{ id: string }>()
      for (const x of r.results) seen.add(x.id)
    }
    const work = doc.fork()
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
    if (applied.length === 0) return { version, results, applied, doc }

    const next = version + 1
    const changes = work.changes().map((c) => ({ tbl: c.tbl, id: c.id, data: c.row === null ? null : JSON.stringify(c.row) }))
    const stmts = [
      // the lock: fails (primary key) if someone else committed `next` first
      env.DB.prepare('INSERT INTO scope_versions (scope, version, at) VALUES (?, ?, ?)').bind(scope, next, Date.now()),
      ...chunk(changes, 400).map((part) =>
        env.DB.prepare(
          `INSERT INTO scope_rows (scope, tbl, id, data, version)
           SELECT ?1, json_extract(value, '$.tbl'), json_extract(value, '$.id'), json_extract(value, '$.data'), ?2 FROM json_each(?3) WHERE true
           ON CONFLICT (scope, tbl, id) DO UPDATE SET data = excluded.data, version = excluded.version`,
        ).bind(scope, next, JSON.stringify(part)),
      ),
      ...chunk(applied.map((c) => c.id), 400).map((part) =>
        env.DB.prepare(`INSERT OR IGNORE INTO applied_commands (scope, id, version) SELECT ?1, value, ?2 FROM json_each(?3)`).bind(scope, next, JSON.stringify(part)),
      ),
    ]
    try {
      await env.DB.batch(stmts)
    } catch (e) {
      // lost the race to another writer: reload (only the new rows) and redo, after a short random pause
      if (attempt < 40 && /UNIQUE|PRIMARY KEY|constraint/i.test(String((e as Error).message))) {
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * Math.min(attempt + 1, 5)))
        continue
      }
      throw e
    }
    work.commit()
    remember(scope, { version: next, doc: work })
    if (parsed.kind === 'group' && ops.length) await applyOps(env.DB, parsed.id, ops).catch((e) => console.error('group projection update failed', e))
    return { version: next, results, applied, doc: work }
  }
}
