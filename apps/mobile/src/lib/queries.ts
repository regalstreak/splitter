/**
 * Reads of the big tables (transactions, expenses, settlements, activity), straight from the device
 * database: a page of a list, a month, one row. Each read merges in my unconfirmed changes, so a
 * new expense shows at once. Results are cached per query, so going back to a screen is instant,
 * and re-read when the scopes they come from change.
 */
import { categoryOf, isSpendCategory } from '@splitter/core'
import { groupScope, userScope, type GroupActivity, type GroupExpense, type GroupSettlement, type Row, type Txn } from '@splitter/schema'
import { useCallback, useEffect, useRef, useState } from 'react'

import { getRow, groupSmall, overlayExtras, overlayOf, overlayRow, scanStored, useData, userSmall } from './data.ts'
import type { StoredRow } from './localdb/types.ts'
import { monthRange } from './dates.ts'

// ---- row streams -------------------------------------------------------------------------------

type StreamQuery = { tbl: string; scope?: string; scopes?: (scope: string) => boolean; from?: number; to?: number; asc?: boolean }

const after = (a: StoredRow, b: StoredRow, asc: boolean) => {
  // true when `a` comes before `b` in the stream's order
  if (a.at !== b.at) return asc ? a.at < b.at : a.at > b.at
  return asc ? a.id < b.id : a.id > b.id
}

/** One table's rows in time order, read from the database in pages, with my pending changes merged in. */
class RowStream {
  private buf: StoredRow[] = []
  private before: { at: number; id: string } | undefined
  private exhausted = false
  private extras: StoredRow[] = []
  constructor(
    private q: StreamQuery,
    private page = 200,
  ) {
    const st = useData.getState()
    const scopes = new Set(st.pending.map((p) => p.scope))
    for (const scope of scopes) {
      if (q.scope !== undefined ? scope !== q.scope : q.scopes && !q.scopes(scope)) continue
      for (const r of overlayExtras(overlayOf(scope), q.tbl)) {
        if ((q.from !== undefined && r.at < q.from) || (q.to !== undefined && r.at >= q.to)) continue
        this.extras.push(r)
      }
    }
    this.extras.sort((a, b) => (after(a, b, Boolean(q.asc)) ? -1 : 1))
  }

  private async fill() {
    const rows = await scanStored({ tbl: this.q.tbl, scope: this.q.scope, from: this.q.from, to: this.q.to, before: this.before, limit: this.page, asc: this.q.asc })
    if (rows.length < this.page) this.exhausted = true
    const last = rows[rows.length - 1]
    if (last) this.before = { at: last.at, id: last.id }
    for (const r of rows) {
      if (this.q.scopes && !this.q.scopes(r.scope)) continue
      const o = overlayOf(r.scope)
      if (o?.changes.has(`${r.tbl}\u0000${r.id}`)) continue // its pending version is in `extras`
      const x = overlayRow(o, r)
      if (x) this.buf.push(x)
    }
  }

  async peek(): Promise<StoredRow | undefined> {
    while (!this.buf.length && !this.exhausted) await this.fill()
    const s = this.buf[0]
    const x = this.extras[0]
    if (!s) return x
    if (!x) return s
    return after(x, s, Boolean(this.q.asc)) ? x : s
  }

  async next(): Promise<StoredRow | undefined> {
    const r = await this.peek()
    if (!r) return undefined
    if (r === this.extras[0]) this.extras.shift()
    else this.buf.shift()
    return r
  }
}

/** Merge several streams by time, mapping rows to items and keeping those that pass. */
class Merged<T> {
  done = false
  constructor(
    private streams: RowStream[],
    private map: (r: StoredRow) => T | null,
    private asc = false,
  ) {}
  async next(n: number): Promise<T[]> {
    const out: T[] = []
    while (out.length < n) {
      let best: { i: number; r: StoredRow } | null = null
      for (let i = 0; i < this.streams.length; i++) {
        const r = await this.streams[i]!.peek()
        if (r && (!best || after(r, best.r, this.asc))) best = { i, r }
      }
      if (!best) {
        this.done = true
        break
      }
      await this.streams[best.i]!.next()
      const item = this.map(best.r)
      if (item !== null) out.push(item)
    }
    return out
  }
}

// ---- the money feed: my bank transactions + my share of group bills ----------------------------

export type MyShare = {
  groupId: string
  expenseId: string
  description: string
  category: string
  spentAt: number
  share: number
  paid: number
  /** whole bill */
  total: number
  /** member ids of whoever paid */
  payers: string[]
  currency: string
  sourceTxnId: string | null
}

/**
 * One row of the money feed. Either a bank / manual transaction, or my share of a group bill.
 * A bank transaction that was split shows up once, as its group share, so nothing is doubled.
 */
export type FeedItem = {
  key: string
  kind: 'txn' | 'share'
  title: string
  category: string
  /** what the row shows: the transaction amount, or my share of a group bill */
  amount: number
  currency: string
  at: number
  credit: boolean
  /** counts towards "you spent" */
  counts: boolean
  txn?: Txn
  share?: MyShare & { groupName: string; payerNames: string[] }
}

/** A bank debit nobody has split yet: offers swipe-to-split. */
export const canSplit = (t: Txn) => (t.status === 'new' || t.status === 'personal') && t.direction === 'debit' && isSpendCategory(t.category)

const countsAsSpend = (t: Txn) => t.direction === 'debit' && isSpendCategory(t.category) && t.status !== 'ignored' && t.status !== 'settlement'

type GroupCtx = { name: string; me: string | null; names: Map<string, string> }

/** Names and my member id for each group I'm in (from memory). */
const groupContext = () => {
  const st = useData.getState()
  const out = new Map<string, GroupCtx>()
  for (const g of userSmall(st).groups) {
    if (g.leftAt !== null) continue
    const s = groupSmall(g.id, st)
    const me = s.members.find((m) => m.removedAt === null && m.userId === st.userId)?.id ?? g.myMemberId
    out.set(g.id, { name: s.info?.name || g.name, me, names: new Map(s.members.map((m) => [m.id, m.name])) })
  }
  return out
}

const txnItem = (t: Txn, groups: Map<string, GroupCtx>): FeedItem | null => {
  if (t.deletedAt !== null) return null
  if (t.status === 'split' && t.groupId && t.expenseId && groups.has(t.groupId)) return null // shown as the group share
  const splitElsewhere = t.status === 'split'
  return {
    key: `t:${t.id}`,
    kind: 'txn',
    title: t.merchant,
    category: t.category,
    amount: splitElsewhere && t.myShare !== null ? t.myShare : t.amount,
    currency: t.currency,
    at: t.occurredAt,
    credit: t.direction === 'credit',
    counts: countsAsSpend(t),
    txn: t,
  }
}

const shareItem = (groupId: string, e: GroupExpense, groups: Map<string, GroupCtx>): FeedItem | null => {
  const g = groups.get(groupId)
  if (!g?.me || e.deletedAt !== null) return null
  const share = e.shares.find((s) => s.memberId === g.me)?.amount ?? 0
  if (share <= 0) return null
  const payers = e.payers.map((p) => p.memberId)
  return {
    key: `s:${groupId}:${e.id}`,
    kind: 'share',
    title: e.description,
    category: e.category,
    amount: share,
    currency: e.currency,
    at: e.spentAt,
    credit: false,
    counts: isSpendCategory(e.category),
    share: {
      groupId,
      expenseId: e.id,
      description: e.description,
      category: e.category,
      spentAt: e.spentAt,
      share,
      paid: e.payers.find((p) => p.memberId === g.me)?.amount ?? 0,
      total: e.amount,
      payers,
      currency: e.currency,
      sourceTxnId: e.sourceTxnId,
      groupName: g.name,
      payerNames: payers.map((id) => (id === g.me ? 'You' : (g.names.get(id) ?? 'Someone'))),
    },
  }
}

export type FeedOpts = { from?: number; to?: number; match?: (i: FeedItem) => boolean; asc?: boolean }

/** A cursor over the feed, newest first: `next(n)` reads only as much of the database as it needs. */
export const feedCursor = (opts: FeedOpts = {}) => {
  const st = useData.getState()
  const groups = groupContext()
  const me = userScope(st.userId!)
  const streams = [
    new RowStream({ tbl: 'transactions', scope: me, from: opts.from, to: opts.to, asc: opts.asc }),
    new RowStream({ tbl: 'expenses', scopes: (s) => groups.has(s.slice(2)), from: opts.from, to: opts.to, asc: opts.asc }),
  ]
  return new Merged<FeedItem>(
    streams,
    (r) => {
      const item = r.tbl === 'transactions' ? txnItem(r.data as Txn, groups) : shareItem(r.scope.slice(2), r.data as GroupExpense, groups)
      return item && (!opts.match || opts.match(item)) ? item : null
    },
    opts.asc,
  )
}

/** "My spend" for a month: personal bank spends + my share of every group expense. */
export type MonthSpend = {
  total: number
  /** everything in the month (spends and not), newest first */
  all: FeedItem[]
  /** what counts towards spend */
  items: FeedItem[]
  categories: { id: string; label: string; amount: number }[]
  byDay: number[]
  merchants: [string, number][]
  loading: boolean
}

export const monthSpendOf = async (month: string, currency = 'INR'): Promise<MonthSpend> => {
  const { start, end, days } = monthRange(month)
  const cur = feedCursor({ from: start, to: end })
  const all: FeedItem[] = []
  while (!cur.done) all.push(...(await cur.next(500)))
  const items = all.filter((i) => i.counts && i.currency === currency)
  const byCategory = new Map<string, number>()
  const byDay = Array.from({ length: days }, () => 0)
  const byMerchant = new Map<string, number>()
  let total = 0
  for (const i of items) {
    total += i.amount
    byCategory.set(i.category, (byCategory.get(i.category) ?? 0) + i.amount)
    const day = new Date(i.at).getDate() - 1
    byDay[day] = (byDay[day] ?? 0) + i.amount
    byMerchant.set(i.title, (byMerchant.get(i.title) ?? 0) + i.amount)
  }
  const categories = [...byCategory.entries()].map(([id, amount]) => ({ ...categoryOf(id), amount })).sort((a, b) => b.amount - a.amount)
  const merchants = [...byMerchant.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  return { total, all, items, categories, byDay, merchants, loading: false }
}

/** When my money history starts (null: nothing yet). */
export const oldestAt = async () => (await feedCursor({ asc: true }).next(1))[0]?.at ?? null

// ---- hooks -------------------------------------------------------------------------------------

const cache = new Map<string, unknown>()
const CACHE_MAX = 60
const remember = (k: string, v: unknown) => {
  cache.delete(k)
  cache.set(k, v)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
}

/** Any data change (sync or my own edit). */
const useRev = () => useData((s) => (s.ready ? s.rev : -1))

/** Run an async read; re-run when `dep` changes. Shows the last result for `key` meanwhile. */
export const useQuery = <T,>(key: string | null, run: () => Promise<T>, dep: unknown) => {
  const [state, setState] = useState<{ key: string | null; data: T | undefined }>(() => ({ key, data: key ? (cache.get(key) as T | undefined) : undefined }))
  const runRef = useRef(run)
  runRef.current = run
  useEffect(() => {
    if (!key) return
    if (state.key !== key) setState({ key, data: cache.get(key) as T | undefined })
    let live = true
    runRef
      .current()
      .then((data) => {
        remember(key, data)
        if (live) setState({ key, data })
      })
      .catch((e) => console.warn('query failed', key, e))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dep])
  return state.key === key ? state.data : key ? (cache.get(key) as T | undefined) : undefined
}

const EMPTY_MONTH = (month: string): MonthSpend => ({ total: 0, all: [], items: [], categories: [], byDay: Array.from({ length: monthRange(month).days }, () => 0), merchants: [], loading: true })

export const useMonthSpend = (month: string, currency = 'INR'): MonthSpend => {
  const rev = useRev()
  const ready = rev >= 0
  return useQuery(ready ? `month:${month}:${currency}` : null, () => monthSpendOf(month, currency), rev) ?? EMPTY_MONTH(month)
}

/** Start of my money history (undefined while loading, null when there's nothing). */
export const useOldestAt = () => {
  const rev = useRev()
  return useQuery(rev >= 0 ? 'oldest' : null, oldestAt, rev)
}

/**
 * A growing list read page by page. `make` builds a fresh cursor; when data changes the list is
 * re-read up to the length already shown, so scroll position and new rows both survive.
 */
export const usePagedList = <T,>(key: string, make: () => Merged<T>, pageSize = 60) => {
  const rev = useRev()
  const [state, setState] = useState<{ key: string; items: T[]; done: boolean; loading: boolean }>(() => {
    const cached = cache.get(`list:${key}`) as { items: T[]; done: boolean } | undefined
    return { key, items: cached?.items ?? [], done: cached?.done ?? false, loading: true }
  })
  const cursor = useRef<Merged<T> | null>(null)
  const shown = useRef(state.items.length)
  const makeRef = useRef(make)
  makeRef.current = make
  const busy = useRef(false)
  const gen = useRef(0)

  useEffect(() => {
    if (rev < 0) return
    const my = ++gen.current
    const c = makeRef.current()
    cursor.current = c
    busy.current = true
    const want = Math.max(pageSize, state.key === key ? shown.current : 0)
    c.next(want)
      .then((items) => {
        if (gen.current !== my) return
        shown.current = items.length
        remember(`list:${key}`, { items, done: c.done })
        setState({ key, items, done: c.done, loading: false })
      })
      .catch((e) => console.warn('list failed', key, e))
      .finally(() => {
        if (gen.current === my) busy.current = false
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, rev])

  const loadMore = useCallback(() => {
    const c = cursor.current
    if (!c || c.done || busy.current) return
    busy.current = true
    const my = gen.current
    c.next(pageSize)
      .then((more) => {
        if (gen.current !== my) return
        setState((s) => {
          const items = [...s.items, ...more]
          shown.current = items.length
          remember(`list:${key}`, { items, done: c.done })
          return { key, items, done: c.done, loading: false }
        })
      })
      .finally(() => {
        if (gen.current === my) busy.current = false
      })
  }, [key, pageSize])

  const current = state.key === key ? state : { key, items: (cache.get(`list:${key}`) as { items: T[] } | undefined)?.items ?? [], done: false, loading: true }
  return { items: current.items, done: current.done, loading: current.loading, loadMore }
}

/** The money feed, page by page. `key` must change whenever `opts` does. */
export const useFeedList = (key: string, opts: FeedOpts = {}, pageSize = 60) => usePagedList(`feed:${key}`, () => feedCursor(opts), pageSize)

export type GroupItem = { kind: 'expense'; at: number; e: GroupExpense } | { kind: 'settlement'; at: number; s: GroupSettlement }

/** A group's expenses and payments, newest first, page by page. */
export const useGroupItems = (groupId: string, pageSize = 50) => {
  const scope = groupScope(groupId)
  return usePagedList<GroupItem>(
    `group:${groupId}`,
    () =>
      new Merged<GroupItem>([new RowStream({ tbl: 'expenses', scope }), new RowStream({ tbl: 'settlements', scope })], (r) => {
        const d = r.data as GroupExpense & GroupSettlement
        if (d.deletedAt !== null) return null
        return r.tbl === 'expenses' ? { kind: 'expense', at: r.at, e: d } : { kind: 'settlement', at: r.at, s: d }
      }),
    pageSize,
  )
}

/** A group's activity feed, newest first. */
export const useGroupActivity = (groupId: string, pageSize = 30) =>
  usePagedList<GroupActivity>(`activity:${groupId}`, () => new Merged<GroupActivity>([new RowStream({ tbl: 'activity', scope: groupScope(groupId) })], (r) => r.data as GroupActivity), pageSize)

/** One row, live (undefined while loading, null when it doesn't exist). */
export const useRow = <T extends Row>(scope: string | null, tbl: string, id: string | null | undefined): T | null | undefined => {
  const dep = useData((s) => (s.ready && scope ? `${s.revs[scope] ?? 0}` : null))
  const key = scope && id && dep !== null ? `row:${scope}:${tbl}:${id}` : null
  const v = useQuery(key, async () => (await getRow<T>(scope!, tbl, id!)) ?? null, dep)
  return key ? v : id ? undefined : null
}

export const useTxn = (id: string | null | undefined) => {
  const uid = useData((s) => s.userId)
  return useRow<Txn>(uid ? userScope(uid) : null, 'transactions', id)
}

export const useExpense = (groupId: string | null | undefined, id: string | null | undefined) => useRow<GroupExpense>(groupId ? groupScope(groupId) : null, 'expenses', id)
