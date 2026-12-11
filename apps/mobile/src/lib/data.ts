/**
 * App data: the server is the source of truth (D1 scopes, see apps/server/src/scopes.ts).
 *
 * Built for years of history (tens of thousands of bank transactions, long-lived groups):
 * - Rows live in an on-device database (localdb/): SQLite on phones, IndexedDB on web. A sync page
 *   writes only the rows it carries, in one transaction, off the UI thread.
 * - Memory holds only the small tables (profile, budgets, rules, my groups; each group's info,
 *   members and running balances). Lists and months are read from the database a page at a time
 *   (queries.ts); nothing ever loads or re-sorts everything.
 * - Changes are commands. They're queued (saved immediately), shown at once by applying them on top
 *   of the stored rows with the same rules the server uses, sent in order, and confirmed or
 *   rejected one by one. A rejected command is dropped with a message; it never blocks the rest.
 * - Sync = send the queue, then download rows changed since our versions, in pages. It runs on
 *   launch, on foreground, every few seconds while open, and right after every change.
 */
import {
  applyCommand,
  atOf,
  Doc,
  groupScope,
  isSmallTable,
  needsOf,
  newId,
  parseScope,
  SMALL_TABLES,
  userEvents,
  userScope,
  type CommandInput,
  type GroupExpense,
  type GroupInfo,
  type GroupMember,
  type Ledger,
  type Budget,
  type MyGroup,
  type Profile,
  type Row,
  type Rule,
  type Txn,
} from '@splitter/schema'
import { useMemo } from 'react'
import { create } from 'zustand'

import { ApiError, request } from './api.ts'
import { keyOf, type Key, type LocalStore, type Meta, type ScopeWrite, type StoredRow, type SyncCursor } from './localdb/types.ts'
import { openLocalStore } from './platform/localdb'
import { kv } from './prefs.ts'
import { useSession } from './session.ts'

type Tables = Map<string, Map<string, Row>>
type ScopeInfo = { version: number; after: SyncCursor | null; denied: boolean }
export type Pending = { scope: string; id: string; name: string; args: Record<string, unknown>; at: number; confirmedAt?: number; quiet?: boolean }
export type Rejection = { id: string; name: string; error: string; at: number }

type DataState = {
  userId: string | null
  /** the device database is open and the small tables are in memory */
  ready: boolean
  /** sync progress per scope (present = we've heard from the server about it) */
  scopes: Record<string, ScopeInfo>
  /** small tables per scope */
  small: Record<string, Tables>
  /** big-table rows my pending commands read (key → row, null = not stored) */
  pinned: Record<string, Row | null>
  pending: Pending[]
  rejected: Rejection[]
  /** per-scope change counter: queries re-run when the scopes they read change */
  revs: Record<string, number>
  /** bumps on any change */
  rev: number
  /** last successful contact with the server */
  lastSyncAt: number
  syncError: string | null
  /** rows still to download on the first sync of a big account (0 when idle) */
  downloading: boolean
}

const ALL_SMALL = [...SMALL_TABLES.group, ...SMALL_TABLES.user]

const initial = (): DataState => ({
  userId: null,
  ready: false,
  scopes: {},
  small: {},
  pinned: {},
  pending: [],
  rejected: [],
  revs: {},
  rev: 0,
  lastSyncAt: 0,
  syncError: null,
  downloading: false,
})

export const useData = create<DataState>(initial)

const myId = () => useSession.getState().session?.userId ?? null

let store: LocalStore | null = null
let opening: { userId: string; done: Promise<void> } | null = null

// ---- persistence of the queue ------------------------------------------------------------------

const pendingKey = (userId: string) => `splitter.pending.v2.${userId}`

/** The queue of unsent changes is small and precious: saved synchronously on every change. */
const savePending = () => {
  const st = useData.getState()
  if (!st.userId) return
  try {
    kv.set(pendingKey(st.userId), st.pending)
  } catch (e) {
    console.warn('saving pending changes failed', e)
  }
}

/** Everything is written as it happens; kept for the app's background / page-hide hooks. */
export const persistNow = () => savePending()

const bump = (s: DataState, scopes: Iterable<string>) => {
  const revs = { ...s.revs }
  for (const sc of scopes) revs[sc] = (revs[sc] ?? 0) + 1
  return { revs, rev: s.rev + 1 }
}

/** Change the queue: saved now, affected views re-read, rows it needs pinned. */
const setPending = (fn: (p: Pending[]) => Pending[], extra: Partial<DataState> = {}) => {
  useData.setState((s) => {
    const next = fn(s.pending)
    const touched = new Set<string>()
    const before = new Set(s.pending.map((p) => p.id))
    const after = new Set(next.map((p) => p.id))
    for (const p of s.pending) if (!after.has(p.id)) touched.add(p.scope)
    for (const p of next) if (!before.has(p.id)) touched.add(p.scope)
    return { pending: next, ...(touched.size ? bump(s, touched) : {}), ...extra }
  })
  savePending()
  void pinNeeds()
}

// ---- open / close ------------------------------------------------------------------------------

/** Open this account's on-device data (launch / sign-in). Fast: only small tables are read. */
export const openData = (userId: string): Promise<void> => {
  const st = useData.getState()
  if (st.userId === userId && st.ready) return Promise.resolve()
  if (opening?.userId === userId) return opening.done
  const done = (async () => {
    if (store) await store.close().catch(() => {})
    store = null
    // the single-blob cache of the first server-sync version: superseded by the database
    kv.remove(`splitter.data.v2.${userId}`)
    const s = await openLocalStore(userId)
    const { metas, small } = await s.load(ALL_SMALL)
    store = s
    const scopes: Record<string, ScopeInfo> = {}
    for (const m of metas) scopes[m.scope] = { version: m.version, after: m.after, denied: m.denied }
    const tables: Record<string, Tables> = {}
    for (const r of small) {
      const t = (tables[r.scope] ??= new Map())
      let rows = t.get(r.tbl)
      if (!rows) t.set(r.tbl, (rows = new Map()))
      rows.set(r.id, r.data)
    }
    useData.setState({ ...initial(), userId, ready: true, scopes, small: tables, pending: kv.get<Pending[]>(pendingKey(userId), []), rev: 1 })
    await pinNeeds()
  })()
  opening = { userId, done }
  return done.finally(() => {
    if (opening?.done === done) opening = null
  })
}

/** Forget everything on this device for an account (sign-out). */
export const clearData = async (userId?: string) => {
  if (userId) kv.remove(pendingKey(userId))
  const s = store
  store = null
  useData.setState(initial())
  if (s) await s.destroy().catch((e) => console.warn('deleting local data failed', e))
}

// ---- views: small tables (in memory) -----------------------------------------------------------

const EMPTY_TABLES: Tables = new Map()

/** A doc over a scope's small tables + pinned rows (+ `extra`), with my pending commands applied. */
const viewDoc = (st: DataState, scope: string, extra: StoredRow[] = []) => {
  const base: Tables = new Map(st.small[scope] ?? EMPTY_TABLES)
  const add = (tbl: string, id: string, row: Row) => {
    let t = base.get(tbl)
    if (!t || t === st.small[scope]?.get(tbl)) base.set(tbl, (t = new Map(t ?? [])))
    t.set(id, row)
  }
  const prefix = `${scope}\u0000`
  for (const [k, row] of Object.entries(st.pinned)) {
    if (!row || !k.startsWith(prefix)) continue
    const [, tbl, id] = k.split('\u0000') as [string, string, string]
    add(tbl, id, row)
  }
  for (const r of extra) add(r.tbl, r.id, r.data)
  const d = new Doc(base)
  const kind = parseScope(scope)?.kind
  if (kind) for (const p of st.pending) if (p.scope === scope) applyCommand(kind, d, p.name, p.args)
  return d
}

export type GroupSmall = {
  info: GroupInfo | undefined
  members: GroupMember[]
  ledger: Ledger | undefined
  /** first sync of this group finished */
  loaded: boolean
  denied: boolean
}

export type UserSmall = { profile: Profile | undefined; budgets: Budget[]; rules: Rule[]; groups: MyGroup[]; loaded: boolean }

const complete = (st: DataState, scope: string) => {
  const s = st.scopes[scope]
  return Boolean(s) && s!.after === null
}

export const groupSmall = (groupId: string, st = useData.getState()): GroupSmall => {
  const scope = groupScope(groupId)
  const d = viewDoc(st, scope)
  return {
    info: d.all<GroupInfo>('info')[0],
    members: d.all<GroupMember>('members').sort((a, b) => a.addedAt - b.addedAt),
    ledger: d.get<Ledger>('ledger', 'sum'),
    loaded: complete(st, scope) || Boolean(d.all('info').length),
    denied: Boolean(st.scopes[scope]?.denied),
  }
}

export const userSmall = (st = useData.getState()): UserSmall => {
  const uid = st.userId ?? myId()
  if (!uid) return { profile: undefined, budgets: [], rules: [], groups: [], loaded: false }
  const scope = userScope(uid)
  const d = viewDoc(st, scope)
  return {
    profile: d.get<Profile>('profile', 'me'),
    budgets: d.all<Budget>('budgets'),
    rules: d.all<Rule>('rules'),
    groups: d.all<MyGroup>('groups').sort((a, b) => b.joinedAt - a.joinedAt),
    loaded: complete(st, scope),
  }
}

/** Pending commands of one scope, as a stable key (views recompute only when it changes). */
const pendingKeyFor = (scope: string) => (s: DataState) => {
  let k = ''
  for (const p of s.pending) if (p.scope === scope) k += `${p.id},`
  return k
}

/** One group's info, members and balances, live. */
export const useGroupSmall = (groupId: string): GroupSmall => {
  const scope = groupScope(groupId)
  const small = useData((s) => s.small[scope])
  const info = useData((s) => s.scopes[scope])
  const pend = useData(pendingKeyFor(scope))
  const pinnedRev = useData((s) => s.revs[`pin:${scope}`] ?? 0)
  return useMemo(
    () => groupSmall(groupId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupId, small, info, pend, pinnedRev],
  )
}

/** My profile, budgets, rules and groups, live. */
export const useUserSmall = (): UserSmall => {
  const uid = useSession((s) => s.session?.userId ?? null)
  const scope = uid ? userScope(uid) : ''
  const small = useData((s) => s.small[scope])
  const info = useData((s) => s.scopes[scope])
  const pend = useData(pendingKeyFor(scope))
  return useMemo(
    () => userSmall(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, small, info, pend],
  )
}

/** My member id in a group: the claimed member, else what my data remembers. */
export const myMemberIdIn = (groupId: string, st = useData.getState()) => {
  const uid = st.userId ?? myId()
  return groupSmall(groupId, st).members.find((m) => m.removedAt === null && m.userId === uid)?.id ?? userSmall(st).groups.find((g) => g.id === groupId)?.myMemberId ?? null
}

// ---- views: big tables (read from the device database) -----------------------------------------

/**
 * What my unconfirmed commands change in a scope's big tables: rows by key (null = deleted), and
 * commands that touch rows they can't name (a category rule), applied row by row on read.
 */
export type Overlay = { scope: string; changes: Map<string, Row | null>; multi: Pending[]; kind: 'group' | 'user' }

const MULTI_ROW = new Set(['v1.RuleSet'])
let overlayCache: { pending: Pending[]; pinned: DataState['pinned']; small: DataState['small']; byScope: Map<string, Overlay | null> } | null = null

export const overlayOf = (scope: string, st = useData.getState()): Overlay | null => {
  if (!overlayCache || overlayCache.pending !== st.pending || overlayCache.pinned !== st.pinned || overlayCache.small !== st.small)
    overlayCache = { pending: st.pending, pinned: st.pinned, small: st.small, byScope: new Map() }
  if (overlayCache.byScope.has(scope)) return overlayCache.byScope.get(scope)!
  const mine = st.pending.filter((p) => p.scope === scope)
  const kind = parseScope(scope)?.kind
  let o: Overlay | null = null
  if (mine.length && kind) {
    const d = viewDoc(st, scope)
    const changes = new Map<string, Row | null>()
    for (const c of d.changes()) if (!isSmallTable(kind, c.tbl)) changes.set(`${c.tbl}\u0000${c.id}`, c.row)
    o = { scope, changes, multi: mine.filter((p) => MULTI_ROW.has(p.name)), kind }
  }
  overlayCache.byScope.set(scope, o)
  return o
}

/** A stored row as I see it (null = my pending changes deleted it). */
export const overlayRow = (o: Overlay | null, r: StoredRow): StoredRow | null => {
  if (!o) return r
  const k = `${r.tbl}\u0000${r.id}`
  if (o.changes.has(k)) {
    const row = o.changes.get(k)!
    return row ? { ...r, data: row, at: atOf(r.tbl, row) } : null
  }
  if (!o.multi.length) return r
  const st = useData.getState()
  const d = new Doc(new Map([...(st.small[o.scope] ?? EMPTY_TABLES), [r.tbl, new Map([[r.id, r.data]])]]))
  for (const p of o.multi) applyCommand(o.kind, d, p.name, p.args)
  const row = d.get(r.tbl, r.id)
  return row ? { ...r, data: row } : null
}

/** Rows my pending commands created or moved, for a table (to merge into a list). */
export const overlayExtras = (o: Overlay | null, tbl: string): StoredRow[] => {
  if (!o) return []
  const out: StoredRow[] = []
  for (const [k, row] of o.changes) {
    if (!row) continue
    const [t, id] = k.split('\u0000') as [string, string]
    if (t === tbl) out.push({ scope: o.scope, tbl, id, at: atOf(tbl, row), data: row })
  }
  return out
}

/** The device database, once open (a notification can be handled before the app has opened it). */
const db = async () => {
  for (let i = 0; !store && i < 100; i++) await (opening?.done.catch(() => {}) ?? new Promise((r) => setTimeout(r, 100)))
  if (!store) throw new Error('Data is not open')
  return store
}

/** Rows by key, as I see them (missing / deleted ones left out). */
export const getRows = async <T extends Row = Row>(keys: Key[]): Promise<{ key: Key; row: T }[]> => {
  const stored = new Map((await (await db()).get(keys)).map((r) => [keyOf(r), r]))
  const out: { key: Key; row: T }[] = []
  for (const k of keys) {
    const o = overlayOf(k.scope)
    const ck = `${k.tbl}\u0000${k.id}`
    let r: StoredRow | null | undefined = stored.get(keyOf(k))
    if (o?.changes.has(ck)) {
      const row = o.changes.get(ck)!
      r = row ? { ...k, at: atOf(k.tbl, row), data: row } : null
    } else if (r) r = overlayRow(o, r)
    if (r) out.push({ key: k, row: r.data as T })
  }
  return out
}

export const getRow = async <T extends Row = Row>(scope: string, tbl: string, id: string) => (await getRows<T>([{ scope, tbl, id }]))[0]?.row

export const scanStored = async (q: Parameters<LocalStore['scan']>[0]) => (await db()).scan(q)

/** Load the big-table rows pending commands read (so balances etc. show them correctly). */
const pinNeeds = async () => {
  const st = useData.getState()
  if (!store || !st.userId) return
  const needed = new Map<string, Key>()
  const byScope = new Map<string, Pending[]>()
  for (const p of st.pending) byScope.set(p.scope, [...(byScope.get(p.scope) ?? []), p])
  for (const [scope, cmds] of byScope) {
    const kind = parseScope(scope)?.kind
    if (!kind) continue
    for (const k of needsOf(kind, cmds).keys) needed.set(keyOf({ scope, ...k }), { scope, ...k })
  }
  const missing = [...needed.entries()].filter(([k]) => !(k in st.pinned)).map(([, k]) => k)
  const stale = Object.keys(st.pinned).filter((k) => !needed.has(k))
  if (!missing.length && !stale.length) return
  const found = missing.length ? await store.get(missing) : []
  const byKey = new Map(found.map((r) => [keyOf(r), r.data]))
  useData.setState((s) => {
    const pinned = { ...s.pinned }
    for (const k of stale) delete pinned[k]
    for (const k of missing) {
      const kk = keyOf(k)
      if (!(kk in pinned)) pinned[kk] = byKey.get(kk) ?? null
    }
    const scopes = new Set([...missing.map((k) => k.scope), ...stale.map((k) => k.split('\u0000')[0]!)])
    return { pinned, ...bump(s, [...scopes, ...[...scopes].map((x) => `pin:${x}`)]) }
  })
}

// ---- changes ----------------------------------------------------------------------------------

/** Queue commands for a scope; they show immediately and are sent right away. */
export const commitTo = (scope: string, ...cmds: CommandInput[]) => {
  if (!cmds.length) return
  const at = Date.now()
  const added: Pending[] = cmds.map((c) => ({ scope, id: newId(20), name: c.name, args: c.args as Record<string, unknown>, at }))
  setPending((p) => [...p, ...added])
  scheduleSync(30)
}

/** Queue commands that already have ids (rescued changes). `quiet`: a refusal isn't shown. */
export const commitRaw = (scope: string, cmds: { id: string; name: string; args: Record<string, unknown> }[], opts: { quiet?: boolean } = {}) => {
  const at = Date.now()
  setPending((p) => {
    const have = new Set(p.map((x) => x.id))
    return [...p, ...cmds.filter((c) => !have.has(c.id)).map((c) => ({ scope, ...c, at, quiet: opts.quiet }))]
  })
  scheduleSync(30)
}

export const commitUser = (...cmds: CommandInput[]) => {
  const uid = myId()
  if (!uid) throw new Error('Not signed in')
  commitTo(userScope(uid), ...cmds)
}

export const commitGroup = (groupId: string, ...cmds: CommandInput[]) => commitTo(groupScope(groupId), ...cmds)

/** Changes not yet confirmed by the server. */
export const usePendingCount = () => useData((s) => s.pending.filter((p) => p.confirmedAt === undefined).length)

// ---- sync -------------------------------------------------------------------------------------

let running: Promise<void> | null = null
let rerun = false
let timer: ReturnType<typeof setTimeout> | null = null

export const scheduleSync = (ms = 0) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void syncNow()
  }, ms)
}

export const syncNow = (): Promise<void> => {
  if (running) {
    rerun = true
    return running
  }
  running = (async () => {
    try {
      do {
        rerun = false
        await syncOnce()
      } while (rerun)
    } finally {
      running = null
    }
  })()
  return running
}

const reject = (p: Pending, error: string) => {
  if (!p.quiet) console.warn('change refused', p.name, error)
  setPending(
    (list) => list.filter((x) => x.id !== p.id),
    p.quiet ? {} : { rejected: [...useData.getState().rejected, { id: p.id, name: p.name, error, at: Date.now() }].slice(-20) },
  )
}

/** Send queued commands, scope by scope, in order. Returns false when offline / server trouble. */
const flush = async (): Promise<boolean> => {
  const unsent = useData.getState().pending.filter((p) => p.confirmedAt === undefined)
  const order = [...new Set(unsent.map((p) => p.scope))]
  for (const scope of order) {
    const batch = unsent.filter((p) => p.scope === scope).slice(0, 200)
    try {
      const res = await request<{ version: number; results: ({ id: string; ok: true } | { id: string; ok: false; error: string })[] }>('/v2/commands', {
        method: 'POST',
        body: JSON.stringify({ scope, commands: batch.map((p) => ({ id: p.id, name: p.name, args: p.args })) }),
      })
      const byId = new Map(res.results.map((r) => [r.id, r]))
      for (const p of batch) {
        const r = byId.get(p.id)
        if (r && !r.ok) reject(p, r.error)
      }
      const ok = new Set(res.results.filter((r) => r.ok).map((r) => r.id))
      // confirmed: kept (still shown) until the rows we hold include them
      useData.setState((s) => ({ pending: s.pending.map((p) => (ok.has(p.id) ? { ...p, confirmedAt: res.version } : p)) }))
      savePending()
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      if (status === 0 || status >= 500 || status === 429) return false // offline / try again later
      // the server refuses this whole batch (e.g. no longer a member): drop it, tell the user
      for (const p of batch) reject(p, (e as Error).message)
    }
  }
  return true
}

type SyncScope = { version: number; rows?: { tbl: string; id: string; data: Row | null }[]; reset?: boolean; denied?: boolean; more?: boolean; cursor?: SyncCursor }
type SyncResponse = { scopes: Record<string, SyncScope>; groups: string[] }

/** Scopes to keep in sync: my data, groups I'm in, and anything with unsent changes. */
const wantedScopes = (st: DataState) => {
  const uid = st.userId!
  const wanted = new Set<string>([userScope(uid), ...st.pending.map((p) => p.scope)])
  const groups = userSmall(st).groups
  const left = new Set(groups.filter((g) => g.leftAt !== null).map((g) => groupScope(g.id)))
  for (const g of groups) if (g.leftAt === null) wanted.add(groupScope(g.id))
  for (const s of Object.keys(st.scopes)) if (s.startsWith('g:') && !left.has(s)) wanted.add(s)
  return [...wanted]
}

/** Download rows changed since our versions, a page at a time, writing each page to the device. */
const pull = async () => {
  const uid = myId()
  if (!uid || !store) return
  const changedExpenses: { groupId: string; e: GroupExpense }[] = []
  for (let round = 0; round < 500; round++) {
    const st = useData.getState()
    if (st.userId !== uid || !store) return
    const wanted = wantedScopes(st)
    const res = await request<SyncResponse>('/v2/sync', {
      method: 'POST',
      body: JSON.stringify({ scopes: wanted.map((scope) => ({ scope, since: st.scopes[scope]?.version ?? 0, after: st.scopes[scope]?.after ?? null })) }),
    })
    const writes: ScopeWrite[] = []
    // a scope left out of this reply waits for the next page (the row budget went to others)
    let more = false
    for (const [scope, r] of Object.entries(res.scopes)) {
      const prev = st.scopes[scope]
      if (r.denied) {
        if (!prev?.denied) writes.push({ scope, meta: { scope, version: prev?.version ?? 0, after: prev?.after ?? null, denied: true }, rows: [] })
        continue
      }
      if (!r.rows && prev && !prev.denied && !prev.after && prev.version === r.version) continue
      if (r.more) more = true
      const meta: Meta = r.more ? { scope, version: r.reset ? 0 : (prev?.version ?? 0), after: r.cursor ?? null, denied: false } : { scope, version: r.version, after: null, denied: false }
      writes.push({ scope, meta, reset: r.reset, rows: (r.rows ?? []).map((x) => ({ tbl: x.tbl, id: x.id, at: atOf(x.tbl, x.data), data: x.data })) })
      const g = parseScope(scope)
      if (g?.kind === 'group') for (const x of r.rows ?? []) if (x.tbl === 'expenses' && x.data && (x.data as GroupExpense).sourceTxnId) changedExpenses.push({ groupId: g.id, e: x.data as GroupExpense })
    }
    // groups I'm in on the server that this device hasn't seen (joined elsewhere)
    const extra = res.groups.map(groupScope).filter((s) => !wanted.includes(s) && !st.scopes[s])
    if (writes.length) {
      useData.setState({ downloading: more })
      await store.write(writes)
      useData.setState((s) => {
        const small = { ...s.small }
        const pinned = { ...s.pinned }
        const scopes = { ...s.scopes }
        for (const w of writes) {
          const kind = parseScope(w.scope)?.kind
          if (w.reset) delete small[w.scope]
          let copied: Tables | null = null
          for (const r of w.rows) {
            const pk = keyOf({ scope: w.scope, tbl: r.tbl, id: r.id })
            if (pk in pinned) pinned[pk] = r.data
            if (!kind || !isSmallTable(kind, r.tbl)) continue
            if (!copied) copied = small[w.scope] = new Map(small[w.scope] ?? [])
            const t = new Map(copied.get(r.tbl) ?? [])
            if (r.data === null) t.delete(r.id)
            else t.set(r.id, r.data)
            copied.set(r.tbl, t)
          }
          scopes[w.scope] = { version: w.meta!.version, after: w.meta!.after, denied: w.meta!.denied }
        }
        // a confirmed command is dropped once the rows we hold include it
        const pending = s.pending.filter((p) => p.confirmedAt === undefined || (scopes[p.scope]?.after ?? null) !== null || (scopes[p.scope]?.version ?? 0) < p.confirmedAt)
        return { small, pinned, scopes, pending, ...bump(s, writes.map((w) => w.scope)), lastSyncAt: Date.now(), syncError: null }
      })
      savePending()
    } else useData.setState({ lastSyncAt: Date.now(), syncError: null })
    if (extra.length) {
      useData.setState((s) => ({ scopes: { ...s.scopes, ...Object.fromEntries(extra.map((x) => [x, { version: 0, after: null, denied: false }])) } }))
      more = true
    }
    if (!more) break
  }
  useData.setState({ downloading: false })
  if (changedExpenses.length) await reconcileSplits(changedExpenses).catch((e) => console.warn('split reconcile failed', e))
}

/**
 * Keeps "split" bank transactions pointing at a live expense, whoever changed it (a friend on their
 * phone, an AI assistant): edited → my share follows; moved to another group → the link follows;
 * deleted → the transaction is mine again. Runs on the expenses a sync brought in, not on history.
 */
const reconcileSplits = async (changed: { groupId: string; e: GroupExpense }[]) => {
  const uid = myId()
  if (!uid) return
  const linked = changed.filter((c) => c.e.sourceTxnId)
  if (!linked.length) return
  const me = userScope(uid)
  const txns = new Map((await getRows<Txn>([...new Set(linked.map((c) => c.e.sourceTxnId!))].map((id) => ({ scope: me, tbl: 'transactions', id })))).map((x) => [x.row.id, x.row]))
  const cmds: CommandInput[] = []
  const now = Date.now()
  // live expenses first: an expense moved between groups is a delete in one and an add in the other
  for (const { groupId, e } of linked.filter((c) => c.e.deletedAt === null)) {
    const t = txns.get(e.sourceTxnId!)
    if (!t || t.deletedAt !== null) continue
    const mine = myMemberIdIn(groupId)
    const share = e.shares.find((s) => s.memberId === mine)?.amount ?? 0
    const follows = t.status === 'split' || (t.status === 'new' && t.groupId === null && e.updatedAt >= t.updatedAt)
    if (follows && (t.groupId !== groupId || t.expenseId !== e.id || t.myShare !== share)) {
      cmds.push(userEvents.txnSplit({ id: t.id, groupId, expenseId: e.id, myShare: share, at: now }))
      txns.set(t.id, { ...t, status: 'split', groupId, expenseId: e.id, myShare: share })
    }
  }
  // only undo once every group has finished downloading (the expense may have moved to one that hasn't)
  const st = useData.getState()
  const allIn = userSmall(st)
    .groups.filter((g) => g.leftAt === null)
    .every((g) => complete(st, groupScope(g.id)))
  if (allIn)
    for (const { groupId, e } of linked.filter((c) => c.e.deletedAt !== null)) {
      const t = txns.get(e.sourceTxnId!)
      if (t && t.status === 'split' && t.groupId === groupId && t.expenseId === e.id) {
        cmds.push(userEvents.txnUnsplit({ id: t.id, at: now }))
        txns.set(t.id, { ...t, status: 'new', groupId: null, expenseId: null, myShare: null })
      }
    }
  if (cmds.length) commitUser(...cmds)
}

const syncOnce = async () => {
  if (!myId() || !store) return
  try {
    const online = await flush()
    if (!online) return
    await pull()
  } catch (e) {
    useData.setState({ syncError: (e as Error).message })
  }
}

/** Wait until every queued change has been sent (or the server is unreachable). */
export const flushNow = async () => {
  await syncNow()
  return useData.getState().pending.filter((p) => p.confirmedAt === undefined).length === 0
}
