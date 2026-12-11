/**
 * The app's on-device copy of the server's rows. Built for years of data: writes touch only the
 * rows that changed (one transaction, off the UI thread), and reads are index lookups — by key, or
 * a time range newest-first a page at a time. Nothing ever loads or rewrites everything.
 *
 * Native: SQLite (sql.ts over expo-sqlite). Web: IndexedDB (idb.ts).
 */
import type { Row } from '@splitter/schema'

export type StoredRow = { scope: string; tbl: string; id: string; at: number; data: Row }
export type SyncCursor = { v: number; tbl: string; id: string }

/** Sync progress for a scope: rows are complete up to `version`; `after` = mid-download position. */
export type Meta = { scope: string; version: number; after: SyncCursor | null; denied: boolean }

export type ScopeWrite = {
  scope: string
  /** new progress (null: forget the scope entirely) */
  meta: Meta | null
  /** drop the scope's rows first (server asked us to start over) */
  reset?: boolean
  /** data null = deleted */
  rows: { tbl: string; id: string; at: number; data: Row | null }[]
}

/**
 * Rows of one table, ordered by (at, id): newest first unless `asc`. Optional scope; time window
 * [from, to); continue after `before` (the last row of the previous page).
 */
export type Scan = {
  tbl: string
  scope?: string
  from?: number
  to?: number
  before?: { at: number; id: string }
  limit: number
  asc?: boolean
}

export type Key = { scope: string; tbl: string; id: string }

export interface LocalStore {
  /** Every scope's progress and every row of the given (small) tables. */
  load(smallTables: readonly string[]): Promise<{ metas: Meta[]; small: StoredRow[] }>
  /** Apply sync results atomically. */
  write(batch: ScopeWrite[]): Promise<void>
  get(keys: Key[]): Promise<StoredRow[]>
  scan(q: Scan): Promise<StoredRow[]>
  /** Delete everything (sign-out). */
  destroy(): Promise<void>
  close(): Promise<void>
}

export const keyOf = (k: Key) => `${k.scope}\u0000${k.tbl}\u0000${k.id}`
