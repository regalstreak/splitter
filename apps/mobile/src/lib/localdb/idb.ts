/**
 * LocalStore on IndexedDB (web). Same contract as the SQLite store: compound indexes on
 * (tbl, at, id) and (scope, tbl, at, id) make lists and month ranges cursor walks over an index;
 * a sync page is one readwrite transaction touching only the rows it carries.
 */
import type { Key, LocalStore, Meta, Scan, ScopeWrite, StoredRow } from './types.ts'

type Rec = { scope: string; tbl: string; id: string; at: number; data: unknown }

const req = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'))
  })

// key bounds: numbers sort before strings, strings before arrays
const LOW_ID = ''
const HIGH = [] as unknown as string

export const openIdb = (name: string, factory: IDBFactory = indexedDB): Promise<LocalStore> =>
  new Promise((resolve, reject) => {
    const open = factory.open(name, 1)
    open.onupgradeneeded = () => {
      const db = open.result
      const rows = db.createObjectStore('rows', { keyPath: ['scope', 'tbl', 'id'] })
      rows.createIndex('tbl_at', ['tbl', 'at', 'id'])
      rows.createIndex('scope_tbl_at', ['scope', 'tbl', 'at', 'id'])
      db.createObjectStore('meta', { keyPath: 'scope' })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(idbStore(open.result, name, factory))
  })

const idbStore = (db: IDBDatabase, name: string, factory: IDBFactory): LocalStore => ({
  async load(smallTables) {
    const tx = db.transaction(['rows', 'meta'], 'readonly')
    const metas = (await req(tx.objectStore('meta').getAll())) as Meta[]
    const idx = tx.objectStore('rows').index('tbl_at')
    const small: StoredRow[] = []
    for (const t of smallTables) {
      const recs = (await req(idx.getAll(IDBKeyRange.bound([t, -Infinity, LOW_ID], [t, Infinity, HIGH])))) as Rec[]
      for (const r of recs) small.push(r as StoredRow)
    }
    return { metas, small }
  },

  write(batch: ScopeWrite[]) {
    // every request is issued synchronously; the transaction commits once they finish
    const tx = db.transaction(['rows', 'meta'], 'readwrite')
    const rows = tx.objectStore('rows')
    const meta = tx.objectStore('meta')
    for (const w of batch) {
      if (w.reset || w.meta === null) rows.delete(IDBKeyRange.bound([w.scope], [w.scope, HIGH]))
      for (const r of w.rows) {
        if (r.data === null) rows.delete([w.scope, r.tbl, r.id])
        else rows.put({ scope: w.scope, tbl: r.tbl, id: r.id, at: r.at, data: r.data } satisfies Rec)
      }
      if (w.meta === null) meta.delete(w.scope)
      else meta.put(w.meta)
    }
    return done(tx)
  },

  async get(keys: Key[]) {
    const tx = db.transaction('rows', 'readonly')
    const store = tx.objectStore('rows')
    const found = await Promise.all(keys.map((k) => req(store.get([k.scope, k.tbl, k.id])) as Promise<Rec | undefined>))
    return found.filter((r): r is Rec => Boolean(r)) as StoredRow[]
  },

  scan(q: Scan) {
    const tx = db.transaction('rows', 'readonly')
    const store = tx.objectStore('rows')
    const idx = q.scope !== undefined ? store.index('scope_tbl_at') : store.index('tbl_at')
    const prefix = q.scope !== undefined ? [q.scope, q.tbl] : [q.tbl]
    let lower: unknown[] = [...prefix, q.from ?? -Infinity, LOW_ID]
    let lowerOpen = false
    let upper: unknown[] = q.to !== undefined ? [...prefix, q.to, LOW_ID] : [...prefix, Infinity, HIGH]
    let upperOpen = q.to !== undefined
    if (q.before) {
      if (q.asc) {
        const b = [...prefix, q.before.at, q.before.id]
        if (indexedDB_cmp(factory, b, lower) >= 0) {
          lower = b
          lowerOpen = true
        }
      } else {
        const b = [...prefix, q.before.at, q.before.id]
        if (indexedDB_cmp(factory, b, upper) <= 0) {
          upper = b
          upperOpen = true
        }
      }
    }
    if (indexedDB_cmp(factory, lower, upper) > 0) return Promise.resolve([])
    const range = IDBKeyRange.bound(lower, upper, lowerOpen, upperOpen)
    return new Promise<StoredRow[]>((resolve, reject) => {
      const out: StoredRow[] = []
      const cur = idx.openCursor(range, q.asc ? 'next' : 'prev')
      cur.onerror = () => reject(cur.error)
      cur.onsuccess = () => {
        const c = cur.result
        if (!c || out.length >= q.limit) return resolve(out)
        out.push(c.value as StoredRow)
        c.continue()
      }
    })
  },

  destroy() {
    db.close()
    return new Promise<void>((resolve, reject) => {
      const r = factory.deleteDatabase(name)
      r.onsuccess = () => resolve()
      r.onerror = () => reject(r.error)
      r.onblocked = () => resolve()
    })
  },

  async close() {
    db.close()
  },
})

const indexedDB_cmp = (factory: IDBFactory, a: unknown, b: unknown) => factory.cmp(a, b)
