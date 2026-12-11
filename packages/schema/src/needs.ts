/**
 * Which rows a command reads. Scopes grow for years (a user's bank transactions, a flat's
 * expenses), so neither the server nor the app ever loads a whole scope: before applying commands
 * they load the small tables plus exactly the rows listed here.
 */
import type { Row } from './doc.ts'

/** Tables that stay small forever: always loaded / kept in memory. Everything else is fetched by key or range. */
export const SMALL_TABLES = {
  group: ['info', 'members', 'ledger'],
  user: ['profile', 'budgets', 'rules', 'groups'],
} as const

export const isSmallTable = (kind: 'group' | 'user', tbl: string) => (SMALL_TABLES[kind] as readonly string[]).includes(tbl)

export type Key = { tbl: string; id: string }
export type Needs = {
  /** rows by key (big tables) */
  keys: Key[]
  /** transactions with these merchant keys (a category rule re-categorises them) */
  merchants: string[]
}

export const needsOf = (kind: 'group' | 'user', cmds: readonly { name: string; args: Record<string, unknown> }[]): Needs => {
  const keys = new Map<string, Key>()
  const merchants = new Set<string>()
  const key = (tbl: string, id: unknown) => {
    if (typeof id === 'string' && id) keys.set(`${tbl}\u0000${id}`, { tbl, id })
  }
  for (const { name, args: a } of cmds) {
    if (kind === 'group') {
      if (name.startsWith('v1.Expense')) key('expenses', a.id)
      else if (name.startsWith('v1.Settlement')) key('settlements', a.id)
    } else if (name.startsWith('v1.Txn')) key('transactions', a.id)
    else if (name === 'v1.RuleSet' && typeof a.merchantKey === 'string') merchants.add(a.merchantKey)
  }
  return { keys: [...keys.values()], merchants: [...merchants] }
}

/** The time a row sorts by in lists (0 for rows that don't appear in lists). */
export const atOf = (tbl: string, row: Row | null | undefined): number => {
  if (!row) return 0
  const v = tbl === 'transactions' ? row.occurredAt : tbl === 'expenses' ? row.spentAt : tbl === 'settlements' ? row.settledAt : tbl === 'activity' ? row.at : 0
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}
