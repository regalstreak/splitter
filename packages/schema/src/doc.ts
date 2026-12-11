/**
 * Server-authoritative state, shared by the server (which applies commands and stores rows) and the
 * app (which shows pending commands on top of the server's rows until they are confirmed).
 *
 * A "scope" is one group (`g:<groupId>`) or one user's private data (`u:<userId>`). Its state is a
 * set of tables of rows keyed by id. Commands are applied in the order the server receives them;
 * there is no client-side sequencing, rebasing or conflict detection: last write wins.
 */

export type Row = Record<string, unknown>
export type Command = { id: string; name: string; args: Record<string, unknown> }
export type CommandInput = { name: string; args: unknown }

export const groupScope = (groupId: string) => `g:${groupId}`
export const userScope = (userId: string) => `u:${userId}`
export const parseScope = (scope: string): { kind: 'group' | 'user'; id: string } | null => {
  const m = /^([gu]):([A-Za-z0-9_-]{1,64})$/.exec(scope)
  return m ? { kind: m[1] === 'g' ? 'group' : 'user', id: m[2]! } : null
}

/**
 * Copy-on-write table set. Reads fall through to `base`; writes go to an overlay so a failed
 * commit leaves the base untouched. `changes()` lists what to persist (null = deleted).
 */
export class Doc {
  private overlay = new Map<string, Map<string, Row | null>>()
  readonly base: Map<string, Map<string, Row>>
  constructor(base: Map<string, Map<string, Row>> = new Map()) {
    this.base = base
  }

  get<T extends Row = Row>(tbl: string, id: string): T | undefined {
    const o = this.overlay.get(tbl)
    if (o?.has(id)) return (o.get(id) ?? undefined) as T | undefined
    return this.base.get(tbl)?.get(id) as T | undefined
  }

  all<T extends Row = Row>(tbl: string): T[] {
    const out = new Map<string, Row>(this.base.get(tbl) ?? [])
    for (const [id, row] of this.overlay.get(tbl) ?? []) {
      if (row) out.set(id, row)
      else out.delete(id)
    }
    return [...out.values()] as T[]
  }

  put(tbl: string, id: string, row: Row) {
    let o = this.overlay.get(tbl)
    if (!o) this.overlay.set(tbl, (o = new Map()))
    o.set(id, row)
  }

  /** Merge into an existing row; no-op when the row doesn't exist (like SQL UPDATE … WHERE id). */
  patch(tbl: string, id: string, p: Row) {
    const cur = this.get(tbl, id)
    if (cur) this.put(tbl, id, { ...cur, ...p })
  }

  del(tbl: string, id: string) {
    if (this.get(tbl, id) === undefined) return
    let o = this.overlay.get(tbl)
    if (!o) this.overlay.set(tbl, (o = new Map()))
    o.set(id, null)
  }

  changes(): { tbl: string; id: string; row: Row | null }[] {
    const out: { tbl: string; id: string; row: Row | null }[] = []
    for (const [tbl, rows] of this.overlay) for (const [id, row] of rows) out.push({ tbl, id, row })
    return out
  }

  /** Fold the overlay into the base (after a successful commit). */
  commit() {
    for (const [tbl, rows] of this.overlay) {
      let b = this.base.get(tbl)
      if (!b) this.base.set(tbl, (b = new Map()))
      for (const [id, row] of rows) {
        if (row) b.set(id, row)
        else b.delete(id)
      }
    }
    this.overlay.clear()
  }

  /** An independent copy of the base (the overlay is not copied). */
  fork() {
    return new Doc(new Map([...this.base].map(([t, rows]) => [t, new Map(rows)])))
  }
}
