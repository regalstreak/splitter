import 'fake-indexeddb/auto'

import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { openIdb } from '../src/lib/localdb/idb.ts'
import { sqlStore, type SqlDb, type SqlExec } from '../src/lib/localdb/sql.ts'
import type { LocalStore } from '../src/lib/localdb/types.ts'

const nodeSql = (): SqlDb => {
  const db = new DatabaseSync(':memory:')
  const x: SqlExec = {
    exec: async (sql) => void db.exec(sql),
    run: async (sql, params) => void db.prepare(sql).run(...params),
    all: async (sql, params) => db.prepare(sql).all(...params) as never,
  }
  return {
    ...x,
    tx: async (fn) => {
      db.exec('BEGIN')
      try {
        await fn(x)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    close: async () => db.close(),
    destroy: async () => db.close(),
  }
}

let n = 0
const backends: [string, () => Promise<LocalStore>][] = [
  ['sqlite', () => sqlStore(nodeSql())],
  ['indexeddb', () => openIdb(`test-${n++}`)],
]

const txn = (i: number, at: number) => ({ tbl: 'transactions', id: `t${String(i).padStart(6, '0')}`, at, data: { id: `t${i}`, amount: i, occurredAt: at } })

for (const [name, open] of backends) {
  describe(`local store (${name})`, () => {
    it('writes only what changed and reads by key', async () => {
      const s = await open()
      await s.write([{ scope: 'u:me', meta: { scope: 'u:me', version: 3, after: null, denied: false }, rows: [txn(1, 100), txn(2, 200), { tbl: 'profile', id: 'me', at: 0, data: { name: 'Neil' } }] }])
      await s.write([{ scope: 'u:me', meta: { scope: 'u:me', version: 4, after: null, denied: false }, rows: [{ ...txn(1, 150), data: { id: 't1', amount: 99 } }, { tbl: 'transactions', id: 't000002', at: 0, data: null }] }])
      const got = await s.get([
        { scope: 'u:me', tbl: 'transactions', id: 't000001' },
        { scope: 'u:me', tbl: 'transactions', id: 't000002' },
      ])
      expect(got.map((r) => [r.id, r.at, (r.data as { amount: number }).amount])).toEqual([['t000001', 150, 99]])
      const { metas, small } = await s.load(['profile'])
      expect(metas).toEqual([{ scope: 'u:me', version: 4, after: null, denied: false }])
      expect(small.map((r) => r.data)).toEqual([{ name: 'Neil' }])
    })

    it('pages a time range newest first, across scopes or within one', async () => {
      const s = await open()
      await s.write([
        { scope: 'g:a', meta: { scope: 'g:a', version: 1, after: null, denied: false }, rows: [{ tbl: 'expenses', id: 'a1', at: 10, data: {} }, { tbl: 'expenses', id: 'a2', at: 30, data: {} }] },
        { scope: 'g:b', meta: { scope: 'g:b', version: 1, after: null, denied: false }, rows: [{ tbl: 'expenses', id: 'b1', at: 20, data: {} }, { tbl: 'expenses', id: 'b2', at: 30, data: {} }] },
      ])
      const all = await s.scan({ tbl: 'expenses', limit: 10 })
      expect(all.map((r) => r.id)).toEqual(['b2', 'a2', 'b1', 'a1'])
      const p1 = await s.scan({ tbl: 'expenses', limit: 2 })
      const p2 = await s.scan({ tbl: 'expenses', limit: 2, before: { at: p1[1]!.at, id: p1[1]!.id } })
      expect([...p1, ...p2].map((r) => r.id)).toEqual(['b2', 'a2', 'b1', 'a1'])
      expect((await s.scan({ tbl: 'expenses', scope: 'g:a', limit: 10 })).map((r) => r.id)).toEqual(['a2', 'a1'])
      expect((await s.scan({ tbl: 'expenses', from: 20, to: 30, limit: 10 })).map((r) => r.id)).toEqual(['b1'])
      expect((await s.scan({ tbl: 'expenses', limit: 1, asc: true }))[0]!.id).toBe('a1')
      expect((await s.scan({ tbl: 'expenses', limit: 10, asc: true, before: { at: 20, id: 'b1' } })).map((r) => r.id)).toEqual(['a2', 'b2'])
      expect(await s.scan({ tbl: 'expenses', from: 50, limit: 10 })).toEqual([])
    })

    it('reset and forget drop a scope', async () => {
      const s = await open()
      await s.write([
        { scope: 'g:a', meta: { scope: 'g:a', version: 1, after: null, denied: false }, rows: [{ tbl: 'expenses', id: 'a1', at: 10, data: {} }] },
        { scope: 'g:ab', meta: { scope: 'g:ab', version: 1, after: null, denied: false }, rows: [{ tbl: 'expenses', id: 'x', at: 10, data: {} }] },
      ])
      await s.write([{ scope: 'g:a', reset: true, meta: { scope: 'g:a', version: 1, after: null, denied: false }, rows: [{ tbl: 'expenses', id: 'a9', at: 5, data: {} }] }])
      expect((await s.scan({ tbl: 'expenses', scope: 'g:a', limit: 10 })).map((r) => r.id)).toEqual(['a9'])
      expect((await s.scan({ tbl: 'expenses', scope: 'g:ab', limit: 10 })).map((r) => r.id)).toEqual(['x'])
      await s.write([{ scope: 'g:a', meta: null, rows: [] }])
      expect(await s.scan({ tbl: 'expenses', scope: 'g:a', limit: 10 })).toEqual([])
      expect((await s.load([])).metas.map((m) => m.scope)).toEqual(['g:ab'])
    })

    it('10 years of transactions: page writes and reads stay fast', async () => {
      const s = await open()
      const YEAR = 365 * 864e5
      const total = 50_000
      const t0 = performance.now()
      for (let p = 0; p < total / 2000; p++) {
        const rows = Array.from({ length: 2000 }, (_, i) => txn(p * 2000 + i, Math.floor(((p * 2000 + i) / total) * 10 * YEAR)))
        await s.write([{ scope: 'u:me', meta: { scope: 'u:me', version: p + 1, after: null, denied: false }, rows }])
      }
      const writeAll = performance.now() - t0
      const w0 = performance.now()
      await s.write([{ scope: 'u:me', meta: { scope: 'u:me', version: 999, after: null, denied: false }, rows: [txn(5, 123), txn(77, 456)] }])
      const smallWrite = performance.now() - w0
      const r0 = performance.now()
      const page = await s.scan({ tbl: 'transactions', scope: 'u:me', limit: 60 })
      const month = await s.scan({ tbl: 'transactions', scope: 'u:me', from: 9 * YEAR, to: 9 * YEAR + 30 * 864e5, limit: 5000 })
      const read = performance.now() - r0
      const l0 = performance.now()
      const loaded = await s.load(['profile', 'budgets', 'rules', 'groups', 'info', 'members', 'ledger'])
      const load = performance.now() - l0
      console.log(`${name}: 50k rows written in ${(writeAll / 1000).toFixed(1)} s; a 2-row sync ${smallWrite.toFixed(1)} ms; first page + a month (${month.length}) ${read.toFixed(1)} ms; launch load ${load.toFixed(1)} ms`)
      expect(page.length).toBe(60)
      expect(month.length).toBeGreaterThan(300)
      expect(loaded.small.length).toBe(0)
      // independent of history size: a small sync never rewrites the 50k rows
      expect(smallWrite).toBeLessThan(name === 'sqlite' ? 20 : 200)
      expect(read).toBeLessThan(name === 'sqlite' ? 50 : 500)
      expect(load).toBeLessThan(50)
    }, 120_000)
  })
}
