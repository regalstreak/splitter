/**
 * App data: the server is the source of truth (D1 scopes, see apps/server/src/scopes.ts).
 *
 * - Every scope (each group, plus my private data) is cached here as the server's rows and its
 *   version, persisted on the device so the app opens instantly and works offline.
 * - Changes are commands. They're queued, shown immediately (applied on top of the cached rows with
 *   the same rules the server uses), sent in order, and confirmed or rejected one by one. A rejected
 *   command is dropped with a message; it never blocks the ones after it.
 * - Sync = send the queue, then fetch rows changed since our versions. It runs on launch, when the
 *   app comes to the foreground, every few seconds while it's open, and right after every change.
 */
import {
  applyCommand,
  Doc,
  groupData,
  groupScope,
  newId,
  parseScope,
  userData,
  userScope,
  type CommandInput,
  type GroupData,
  type Row,
  type UserData,
} from '@splitter/schema'
import { useMemo } from 'react'
import { create } from 'zustand'

import { ApiError, request } from './api.ts'
import { kv } from './prefs.ts'
import { useSession } from './session.ts'

type Tables = Map<string, Map<string, Row>>
type ScopeEntry = { version: number; tables: Tables; denied?: boolean }
export type Pending = { scope: string; id: string; name: string; args: Record<string, unknown>; at: number; confirmedAt?: number; quiet?: boolean }
export type Rejection = { id: string; name: string; error: string; at: number }

type DataState = {
  userId: string | null
  scopes: Record<string, ScopeEntry>
  pending: Pending[]
  rejected: Rejection[]
  /** last successful contact with the server */
  lastSyncAt: number
  syncError: string | null
}

const EMPTY: Tables = new Map()

export const useData = create<DataState>(() => ({ userId: null, scopes: {}, pending: [], rejected: [], lastSyncAt: 0, syncError: null }))

const myId = () => useSession.getState().session?.userId ?? null

// ---- persistence ------------------------------------------------------------------------------

const storageKey = (userId: string) => `splitter.data.v2.${userId}`
const pendingKey = (userId: string) => `splitter.pending.v2.${userId}`

type Persisted = { scopes: [string, number, [string, [string, Row][]][]][] }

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

const saveScopes = () => {
  const st = useData.getState()
  if (!st.userId) return
  const data: Persisted = {
    scopes: Object.entries(st.scopes).map(([scope, e]) => [scope, e.version, [...e.tables].map(([t, rows]) => [t, [...rows]] as [string, [string, Row][]])]),
  }
  try {
    kv.set(storageKey(st.userId), data)
  } catch (e) {
    console.warn('saving offline data failed', e)
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
/** Pending changes now; the (bigger) cached rows shortly after. */
const persistSoon = () => {
  savePending()
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    saveScopes()
  }, 800)
}

/** Write everything now (app going to the background / tab closing). */
export const persistNow = () => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  savePending()
  saveScopes()
}

/** Load this account's cached data (call on sign-in / launch). */
export const hydrateData = (userId: string) => {
  if (useData.getState().userId === userId) return
  const saved = kv.get<Persisted | null>(storageKey(userId), null)
  const scopes: Record<string, ScopeEntry> = {}
  for (const [scope, version, tables] of saved?.scopes ?? []) {
    scopes[scope] = { version, tables: new Map(tables.map(([t, rows]) => [t, new Map(rows)])) }
  }
  const pending = kv.get<Pending[]>(pendingKey(userId), [])
  useData.setState({ userId, scopes, pending, rejected: [], lastSyncAt: 0, syncError: null })
}

/** Forget everything on this device for an account (sign-out). */
export const clearData = (userId?: string) => {
  if (userId) {
    kv.remove(storageKey(userId))
    kv.remove(pendingKey(userId))
  }
  useData.setState({ userId: null, scopes: {}, pending: [], rejected: [], lastSyncAt: 0, syncError: null })
}

// ---- views ------------------------------------------------------------------------------------

/** The server's rows for a scope with my unconfirmed commands applied on top. */
const docFor = (scope: string, entry: ScopeEntry | undefined, pending: Pending[]) => {
  const d = new Doc(entry?.tables ?? EMPTY)
  const kind = parseScope(scope)?.kind
  if (kind) for (const p of pending) if (p.scope === scope) applyCommand(kind, d, p.name, p.args)
  return d
}

export type GroupView = GroupData & { loaded: boolean; denied: boolean }

export const groupView = (groupId: string, st = useData.getState()): GroupView => {
  const scope = groupScope(groupId)
  const entry = st.scopes[scope]
  return { ...groupData(docFor(scope, entry, st.pending)), loaded: Boolean(entry), denied: Boolean(entry?.denied) }
}

export const userView = (st = useData.getState()): UserData & { loaded: boolean } => {
  const uid = st.userId ?? myId()
  if (!uid) return { profile: undefined, transactions: [], budgets: [], rules: [], groups: [], loaded: false }
  const scope = userScope(uid)
  const entry = st.scopes[scope]
  return { ...userData(docFor(scope, entry, st.pending)), loaded: Boolean(entry) }
}

const pendingFor = (scope: string) => (s: DataState) => s.pending
const sameScope = (scope: string, pending: Pending[]) => pending.filter((p) => p.scope === scope)

/** One group's data, live. */
export const useGroupData = (groupId: string): GroupView => {
  const scope = groupScope(groupId)
  const entry = useData((s) => s.scopes[scope])
  const pending = useData(pendingFor(scope))
  const mine = useMemo(() => sameScope(scope, pending), [scope, pending])
  // recompute only when this scope's rows or its pending commands change
  const key = mine.map((p) => p.id).join(',')
  return useMemo(
    () => ({ ...groupData(docFor(scope, entry, mine)), loaded: Boolean(entry), denied: Boolean(entry?.denied) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, entry, key],
  )
}

/** My private data (profile, transactions, budgets, rules, groups), live. */
export const useUserData = () => {
  const uid = useSession((s) => s.session?.userId ?? null)
  const scope = uid ? userScope(uid) : ''
  const entry = useData((s) => (scope ? s.scopes[scope] : undefined))
  const pending = useData(pendingFor(scope))
  const mine = useMemo(() => sameScope(scope, pending), [scope, pending])
  const key = mine.map((p) => p.id).join(',')
  return useMemo(
    () => ({ ...userData(docFor(scope, entry, mine)), loaded: Boolean(entry) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, entry, key],
  )
}

// ---- changes ----------------------------------------------------------------------------------

/** Queue commands for a scope; they show immediately and are sent right away. */
export const commitTo = (scope: string, ...cmds: CommandInput[]) => {
  if (!cmds.length) return
  const at = Date.now()
  const added: Pending[] = cmds.map((c) => ({ scope, id: newId(20), name: c.name, args: c.args as Record<string, unknown>, at }))
  useData.setState((s) => ({ pending: [...s.pending, ...added] }))
  persistSoon()
  scheduleSync(30)
}

/** Queue commands that already have ids (rescued changes). `quiet`: a refusal isn't shown. */
export const commitRaw = (scope: string, cmds: { id: string; name: string; args: Record<string, unknown> }[], opts: { quiet?: boolean } = {}) => {
  const at = Date.now()
  useData.setState((s) => {
    const have = new Set(s.pending.map((p) => p.id))
    return { pending: [...s.pending, ...cmds.filter((c) => !have.has(c.id)).map((c) => ({ scope, ...c, at, quiet: opts.quiet }))] }
  })
  persistSoon()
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
  useData.setState((s) => ({
    pending: s.pending.filter((x) => x.id !== p.id),
    rejected: p.quiet ? s.rejected : [...s.rejected, { id: p.id, name: p.name, error, at: Date.now() }].slice(-20),
  }))
  savePending()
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
      useData.setState((s) => ({ pending: s.pending.map((p) => (ok.has(p.id) ? { ...p, confirmedAt: res.version } : p)) }))
      persistSoon()
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      if (status === 0 || status >= 500 || status === 429) return false // offline / try again later
      // the server refuses this whole batch (e.g. no longer a member): drop it, tell the user
      for (const p of batch) reject(p, (e as Error).message)
    }
  }
  return true
}

type SyncResponse = {
  scopes: Record<string, { version: number; rows?: { tbl: string; id: string; data: Row | null }[]; reset?: boolean; denied?: boolean }>
  groups: string[]
}

const pull = async () => {
  const uid = myId()
  if (!uid) return
  const st = useData.getState()
  const me = userScope(uid)
  const wanted = new Set<string>([me, ...Object.keys(st.scopes), ...st.pending.map((p) => p.scope)])
  for (const g of userView(st).groups) if (g.leftAt === null) wanted.add(groupScope(g.id))
  const q = [...wanted].map((s) => `${s}.${st.scopes[s]?.version ?? 0}`).join(',')
  const res = await request<SyncResponse>(`/v2/sync?s=${encodeURIComponent(q)}`)
  // groups I'm a member of on the server but don't know yet (joined on another device): fetch next time
  const extra = res.groups.map(groupScope).filter((s) => !wanted.has(s))
  useData.setState((s) => {
    const scopes = { ...s.scopes }
    for (const [scope, r] of Object.entries(res.scopes)) {
      const prev = scopes[scope]
      if (r.denied) {
        scopes[scope] = { version: prev?.version ?? 0, tables: prev?.tables ?? new Map(), denied: true }
        continue
      }
      if (!r.rows && prev && !prev.denied) continue
      const tables: Tables = r.reset || !prev ? new Map() : new Map(prev.tables)
      const copied = new Set<string>()
      for (const row of r.rows ?? []) {
        let t = tables.get(row.tbl)
        if (!copied.has(row.tbl)) {
          t = new Map(t ?? [])
          tables.set(row.tbl, t)
          copied.add(row.tbl)
        }
        if (row.data === null) t!.delete(row.id)
        else t!.set(row.id, row.data)
      }
      scopes[scope] = { version: r.version, tables }
    }
    // a confirmed command is dropped once the rows we hold include it
    const pending = s.pending.filter((p) => p.confirmedAt === undefined || (scopes[p.scope]?.version ?? 0) < p.confirmedAt)
    return { scopes, pending, lastSyncAt: Date.now(), syncError: null }
  })
  persistSoon()
  if (extra.length) {
    useData.setState((s) => ({ scopes: Object.fromEntries([...Object.entries(s.scopes), ...extra.map((x) => [x, { version: 0, tables: new Map() } as ScopeEntry])]) }))
    rerun = true
  }
}

const syncOnce = async () => {
  if (!myId()) return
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
