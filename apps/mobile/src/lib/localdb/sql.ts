/**
 * LocalStore on SQLite. The executor is tiny so the same code runs on expo-sqlite (phones) and on
 * node:sqlite (tests). Bulk writes are one statement per 500 rows (json_each), inside a single
 * transaction, executed on SQLite's own thread: the JS thread only builds the JSON.
 */
import type { Key, LocalStore, Meta, Scan, ScopeWrite, StoredRow } from './types.ts'

export type SqlExec = {
  exec(sql: string): Promise<void>
  run(sql: string, params: (string | number | null)[]): Promise<void>
  all<T>(sql: string, params: (string | number | null)[]): Promise<T[]>
}
export type SqlDb = SqlExec & {
  /** run `fn` in one exclusive write transaction */
  tx(fn: (x: SqlExec) => Promise<void>): Promise<void>
  close(): Promise<void>
  destroy(): Promise<void>
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS rows (
  scope TEXT NOT NULL,
  tbl TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (scope, tbl, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rows_tbl_at ON rows (tbl, at, id);
CREATE INDEX IF NOT EXISTS rows_scope_tbl_at ON rows (scope, tbl, at, id);
CREATE TABLE IF NOT EXISTS meta (
  scope TEXT PRIMARY KEY NOT NULL,
  version INTEGER NOT NULL,
  after TEXT,
  denied INTEGER NOT NULL DEFAULT 0
);
`

type Raw = { scope: string; tbl: string; id: string; at: number; data: string }
const parse = (r: Raw): StoredRow => ({ scope: r.scope, tbl: r.tbl, id: r.id, at: r.at, data: JSON.parse(r.data) })

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

export const sqlStore = async (db: SqlDb): Promise<LocalStore> => {
  await db.exec(SCHEMA)
  // one write at a time (sync pages and sign-out never overlap)
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn)
    queue = next.catch(() => {})
    return next
  }

  return {
    async load(smallTables) {
      const metas = (await db.all<{ scope: string; version: number; after: string | null; denied: number }>('SELECT scope, version, after, denied FROM meta', [])).map(
        (m): Meta => ({ scope: m.scope, version: m.version, after: m.after ? JSON.parse(m.after) : null, denied: m.denied === 1 }),
      )
      const small = smallTables.length
        ? (await db.all<Raw>(`SELECT scope, tbl, id, at, data FROM rows WHERE tbl IN (${smallTables.map(() => '?').join(',')})`, [...smallTables])).map(parse)
        : []
      return { metas, small }
    },

    write(batch: ScopeWrite[]) {
      return serial(() =>
        db.tx(async (x) => {
          for (const w of batch) {
            if (w.reset || w.meta === null) await x.run('DELETE FROM rows WHERE scope = ?', [w.scope])
            const puts = w.rows.filter((r) => r.data !== null)
            const dels = w.rows.filter((r) => r.data === null)
            for (const part of chunk(puts, 500)) {
              await x.run(
                `INSERT INTO rows (scope, tbl, id, at, data)
                 SELECT ?1, json_extract(value, '$.t'), json_extract(value, '$.i'), json_extract(value, '$.a'), json_extract(value, '$.d') FROM json_each(?2) WHERE true
                 ON CONFLICT (scope, tbl, id) DO UPDATE SET at = excluded.at, data = excluded.data`,
                [w.scope, JSON.stringify(part.map((r) => ({ t: r.tbl, i: r.id, a: r.at, d: JSON.stringify(r.data) })))],
              )
            }
            for (const part of chunk(dels, 500)) {
              await x.run(
                `DELETE FROM rows WHERE scope = ?1 AND (tbl, id) IN (SELECT json_extract(value, '$.t'), json_extract(value, '$.i') FROM json_each(?2))`,
                [w.scope, JSON.stringify(part.map((r) => ({ t: r.tbl, i: r.id })))],
              )
            }
            if (w.meta === null) await x.run('DELETE FROM meta WHERE scope = ?', [w.scope])
            else
              await x.run(
                `INSERT INTO meta (scope, version, after, denied) VALUES (?, ?, ?, ?)
                 ON CONFLICT (scope) DO UPDATE SET version = excluded.version, after = excluded.after, denied = excluded.denied`,
                [w.scope, w.meta.version, w.meta.after ? JSON.stringify(w.meta.after) : null, w.meta.denied ? 1 : 0],
              )
          }
        }),
      )
    },

    async get(keys: Key[]) {
      const groups = new Map<string, { scope: string; tbl: string; ids: string[] }>()
      for (const k of keys) {
        const g = groups.get(`${k.scope}\u0000${k.tbl}`) ?? { scope: k.scope, tbl: k.tbl, ids: [] }
        g.ids.push(k.id)
        groups.set(`${k.scope}\u0000${k.tbl}`, g)
      }
      const out: StoredRow[] = []
      for (const g of groups.values())
        for (const part of chunk([...new Set(g.ids)], 200)) {
          const rows = await db.all<Raw>(`SELECT scope, tbl, id, at, data FROM rows WHERE scope = ? AND tbl = ? AND id IN (${part.map(() => '?').join(',')})`, [g.scope, g.tbl, ...part])
          for (const r of rows) out.push(parse(r))
        }
      return out
    },

    async scan(q: Scan) {
      const where = ['tbl = ?']
      const params: (string | number)[] = [q.tbl]
      if (q.scope !== undefined) {
        where.push('scope = ?')
        params.push(q.scope)
      }
      if (q.from !== undefined) {
        where.push('at >= ?')
        params.push(q.from)
      }
      if (q.to !== undefined) {
        where.push('at < ?')
        params.push(q.to)
      }
      if (q.before) {
        where.push(q.asc ? '(at > ? OR (at = ? AND id > ?))' : '(at < ? OR (at = ? AND id < ?))')
        params.push(q.before.at, q.before.at, q.before.id)
      }
      const dir = q.asc ? 'ASC' : 'DESC'
      const rows = await db.all<Raw>(`SELECT scope, tbl, id, at, data FROM rows WHERE ${where.join(' AND ')} ORDER BY at ${dir}, id ${dir} LIMIT ?`, [...params, q.limit])
      return rows.map(parse)
    },

    destroy: () => serial(() => db.destroy()),
    close: () => serial(() => db.close()),
  }
}
