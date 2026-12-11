/**
 * Splitter's MCP server: lets a user's AI assistant (Claude, ChatGPT, Cursor, …) read their groups,
 * balances and spending, and add expenses or record payments on their behalf.
 *
 * Mounted at /mcp behind OAuth (see oauth.ts): every request carries a token tied to one user,
 * and `ctx.props.userId` is all a tool ever acts as. Writes are commands on the same engine the
 * apps use (scopes.ts, same permission checks), so a change shows up on everyone's phone. Reads are
 * index lookups (a month, a page, one row by id), never a whole history: balances come from each
 * group's running totals.
 *
 * Stateless Streamable HTTP: a fresh server per request, no sessions to keep.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { categorize, CATEGORIES, categoryOf, computeShares, formatMoney, isSpendCategory, merchantKey, minorDigits, SplitError, type SplitType } from '@splitter/core'
import {
  groupEvents,
  groupStoreId,
  newId,
  summarizeLedger,
  userEvents,
  userStoreId,
  type Budget,
  type GroupExpense,
  type GroupInfo,
  type GroupMember,
  type Ledger,
  type MyGroup,
  type Profile,
  type Txn,
} from '@splitter/schema'
import { z } from 'zod'

import { rateLimit } from './auth.ts'
import { getUser, listUserGroups } from './db.ts'
import type { Env } from './env.ts'
import { getRows, rangeRows, smallTables } from './scopes.ts'
import { storeClient, userMessage, type StoredEvent } from './store-client.ts'

export type McpProps = { userId: string }
type Ctx = { env: Env; userId: string; canWrite: boolean }

/** A failure the assistant should read and act on (bad name, not allowed, …). */
class ToolError extends Error {}

// ---- dates: users are in India for now, so days and months are in IST ----------------------------

const TZ_MIN = 330
const dayOf = (ms: number) => new Date(ms + TZ_MIN * 60e3).toISOString().slice(0, 10)
const dayStart = (ymd: string) => {
  const ms = Date.parse(`${ymd}T00:00:00Z`)
  if (!Number.isFinite(ms)) throw new ToolError(`Bad date "${ymd}", use YYYY-MM-DD`)
  return ms - TZ_MIN * 60e3
}
const monthOf = (ms: number) => dayOf(ms).slice(0, 7)
const monthBounds = (ym: string) => {
  if (!/^\d{4}-\d{2}$/.test(ym)) throw new ToolError(`Bad month "${ym}", use YYYY-MM`)
  const [y, m] = ym.split('-').map(Number) as [number, number]
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return { start: dayStart(`${ym}-01`), end: dayStart(`${next}-01`) }
}
const prevMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

// ---- money --------------------------------------------------------------------------------------

const toMinor = (amount: number, currency: string) => {
  const minor = Math.round(amount * 10 ** minorDigits(currency))
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new ToolError('Amount must be a positive number')
  return minor
}
const money = (minor: number, currency = 'INR') => formatMoney(minor, currency)

// ---- data access --------------------------------------------------------------------------------

const userScopeOf = (c: Ctx) => `u:${c.userId}`

/** Profile, budgets, rules and my groups (small tables). */
const readUserSmall = async (c: Ctx) => {
  const d = await smallTables(c.env, userScopeOf(c))
  return { profile: d.get<Profile>('profile', 'me') ?? null, budgets: d.all<Budget>('budgets'), groups: d.all<MyGroup>('groups') }
}

/** One live transaction by id. */
const getTxn = async (c: Ctx, id: string) => (await getRows<Txn>(c.env, userScopeOf(c), 'transactions', [id])).find((t) => t.deletedAt === null) ?? null

/**
 * Newest-first rows of a table within [from, to) that match `keep`, skipping `offset` matches.
 * Reads index pages of 500; stops once it has a page of matches (or after `maxScan` rows).
 */
const scan = async <T extends Record<string, unknown>>(
  c: Ctx,
  scope: string,
  tbl: string,
  opts: { from?: number; to?: number; keep?: (row: T) => boolean; offset?: number; limit: number; maxScan?: number },
) => {
  const out: T[] = []
  let skipped = 0
  let scanned = 0
  const maxScan = opts.maxScan ?? 50_000
  for (let page = 0; ; page++) {
    const rows = await rangeRows<T>(c.env, scope, tbl, { from: opts.from, to: opts.to, limit: 500, offset: page * 500 })
    for (const r of rows) {
      if (opts.keep && !opts.keep(r)) continue
      if (skipped < (opts.offset ?? 0)) {
        skipped++
        continue
      }
      if (out.length === opts.limit) return { rows: out, more: true }
      out.push(r)
    }
    scanned += rows.length
    if (rows.length < 500 || scanned >= maxScan) return { rows: out, more: rows.length === 500 }
  }
}

const commitUser = (c: Ctx, events: StoredEvent[]) => {
  const id = userStoreId(c.userId)
  return storeClient(c.env, c.userId, id).commit(c.userId, id, events)
}

const commitGroup = (c: Ctx, groupId: string, events: StoredEvent[]) => {
  const id = groupStoreId(groupId)
  return storeClient(c.env, c.userId, id).commit(c.userId, id, events)
}

/** An event creator's output, in the shape the store client takes. */
const ev = (e: { name: string; args: unknown }): StoredEvent => ({ name: e.name, args: e.args as Record<string, unknown> })

type Group = {
  id: string
  info: GroupInfo
  members: GroupMember[]
  live: GroupMember[]
  me: string | null
  summary: ReturnType<typeof summarizeLedger>
}

/** A group's info, members and balances (running totals): no expense history is read. */
const loadGroup = async (c: Ctx, groupId: string): Promise<Group> => {
  const d = await smallTables(c.env, `g:${groupId}`)
  const info = d.all<GroupInfo>('info')[0]
  if (!info) throw new ToolError('That group has not synced yet. Try again in a moment.')
  const members = d.all<GroupMember>('members').sort((a, b) => a.addedAt - b.addedAt)
  const me = members.find((m) => m.userId === c.userId && m.removedAt === null)?.id ?? null
  return {
    id: groupId,
    info,
    members,
    live: members.filter((m) => m.removedAt === null),
    me,
    summary: summarizeLedger(d.get<Ledger>('ledger', 'sum'), info.simplifyDebts, me),
  }
}

/** Groups the server says this user is in, named from their own store where it knows them. */
const myGroups = async (c: Ctx) => {
  const [{ results }, user] = await Promise.all([listUserGroups(c.env, c.userId), readUserSmall(c)])
  const mine = new Map(user.groups.map((g) => [g.id, g]))
  return results.map((r) => ({ id: r.id, name: mine.get(r.id)?.name || r.name || 'Group' }))
}

const pick = <T>(items: T[], query: string, label: (t: T) => string, what: string): T => {
  const q = query.trim().toLowerCase()
  const exact = items.filter((i) => label(i).toLowerCase() === q)
  if (exact.length === 1) return exact[0]!
  const partial = items.filter((i) => label(i).toLowerCase().includes(q))
  if (partial.length === 1) return partial[0]!
  const names = items.map(label).join(', ')
  if (partial.length > 1 || exact.length > 1) throw new ToolError(`"${query}" matches more than one ${what}: ${(partial.length > 1 ? partial : exact).map(label).join(', ')}`)
  throw new ToolError(`No ${what} called "${query}". ${names ? `Known: ${names}` : `No ${what}s yet.`}`)
}

const resolveGroup = async (c: Ctx, ref: string) => {
  const groups = await myGroups(c)
  const byId = groups.find((g) => g.id === ref)
  return byId ?? pick(groups, ref, (g) => g.name, 'group')
}

const ME = new Set(['me', 'i', 'myself', 'you', 'self'])

const resolveMember = (g: Group, ref: string): string => {
  if (ME.has(ref.trim().toLowerCase())) {
    if (!g.me) throw new ToolError('You are not a member of this group')
    return g.me
  }
  const byId = g.live.find((m) => m.id === ref)
  return (byId ?? pick(g.live, ref, (m) => m.name, 'member')).id
}

const memberName = (g: Group, id: string) => (id === g.me ? 'You' : (g.members.find((m) => m.id === id)?.name ?? 'Someone'))

/** An expense as the assistant sees it. */
const expenseView = (g: Group, e: GroupExpense) => {
  const myShare = e.shares.find((s) => s.memberId === g.me)?.amount ?? 0
  const iPaid = e.payers.find((p) => p.memberId === g.me)?.amount ?? 0
  return {
    id: e.id,
    date: dayOf(e.spentAt),
    description: e.description,
    amount: money(e.amount, e.currency),
    category: categoryOf(e.category).label,
    paid_by: e.payers.map((p) => `${memberName(g, p.memberId)} ${money(p.amount, e.currency)}`).join(', '),
    split: e.shares.map((s) => `${memberName(g, s.memberId)} ${money(s.amount, e.currency)}`).join(', '),
    your_share: money(myShare, e.currency),
    your_net: iPaid - myShare === 0 ? 'not involved' : iPaid - myShare > 0 ? `you lent ${money(iPaid - myShare, e.currency)}` : `you borrowed ${money(myShare - iPaid, e.currency)}`,
    note: e.note,
    _spentAt: e.spentAt,
    _myShare: myShare,
    _category: e.category,
  }
}

/** Live expenses, newest first, within [from, to), matching `keep`. */
const groupExpenses = async (c: Ctx, g: Group, opts: { from?: number; to?: number; keep?: (e: ReturnType<typeof expenseView>) => boolean; offset?: number; limit: number }) => {
  const r = await scan<GroupExpense>(c, `g:${g.id}`, 'expenses', {
    from: opts.from,
    to: opts.to,
    keep: (e) => e.deletedAt === null && (!opts.keep || opts.keep(expenseView(g, e))),
    offset: opts.offset,
    limit: opts.limit,
  })
  return { rows: r.rows.map((e) => expenseView(g, e)), more: r.more }
}

const strip = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith('_')))

const balanceView = (g: Group) => {
  const cur = g.info.currency
  return {
    your_balance: g.summary.myNet === 0 ? 'settled up' : g.summary.myNet > 0 ? `you are owed ${money(g.summary.myNet, cur)}` : `you owe ${money(-g.summary.myNet, cur)}`,
    members: g.members
      .filter((m) => m.removedAt === null || (g.summary.net[m.id] ?? 0) !== 0)
      .map((m) => {
        const net = g.summary.net[m.id] ?? 0
        return { name: memberName(g, m.id), id: m.id, on_splitter: Boolean(m.userId), balance: net === 0 ? 'settled' : net > 0 ? `gets back ${money(net, cur)}` : `owes ${money(-net, cur)}` }
      }),
    settle_up: g.summary.debts.map((d) => `${memberName(g, d.from)} pays ${memberName(g, d.to)} ${money(d.amount, cur)}`),
  }
}

// ---- spending (same rules as the app's Home screen) ---------------------------------------------

type SpendItem = { title: string; category: string; amount: number; at: number; kind: 'bank' | 'group'; group?: string }

/** My spends in [from, to): personal bank spends + my share of group expenses (a month or two). */
const spendItems = async (c: Ctx, from: number, to: number) => {
  const [user, groupsList] = await Promise.all([readUserSmall(c), myGroups(c)])
  const loaded = await Promise.all(groupsList.map((g) => loadGroup(c, g.id).catch(() => null)))
  const live = loaded.filter((g): g is Group => g !== null)
  const loadedIds = new Set(live.map((g) => g.id))
  const txns = (await rangeRows<Txn>(c.env, userScopeOf(c), 'transactions', { from, to, limit: 20_000 })).filter((t) => t.deletedAt === null)
  const items: SpendItem[] = []
  for (const t of txns) {
    // split bank spends count through their group expense (my share), never twice
    if (t.status === 'split' && t.groupId && t.expenseId && loadedIds.has(t.groupId)) continue
    if (t.direction !== 'debit' || !isSpendCategory(t.category) || t.status === 'ignored' || t.status === 'settlement') continue
    items.push({ title: t.merchant, category: t.category, amount: t.status === 'split' && t.myShare !== null ? t.myShare : t.amount, at: t.occurredAt, kind: 'bank' })
  }
  await Promise.all(
    live.map(async (g) => {
      if (!g.me) return
      for (const e of await rangeRows<GroupExpense>(c.env, `g:${g.id}`, 'expenses', { from, to, limit: 20_000 })) {
        if (e.deletedAt !== null) continue
        const myShare = e.shares.find((s) => s.memberId === g.me)?.amount ?? 0
        if (myShare <= 0 || !isSpendCategory(e.category)) continue
        items.push({ title: e.description, category: e.category, amount: myShare, at: e.spentAt, kind: 'group', group: g.info.name })
      }
    }),
  )
  return { items, budgets: user.budgets, profile: user.profile, groups: live }
}

const monthSummary = (items: SpendItem[], ym: string) => {
  const { start, end } = monthBounds(ym)
  const inMonth = items.filter((i) => i.at >= start && i.at < end)
  const byCat = new Map<string, number>()
  const byMerchant = new Map<string, number>()
  for (const i of inMonth) {
    byCat.set(i.category, (byCat.get(i.category) ?? 0) + i.amount)
    byMerchant.set(i.title, (byMerchant.get(i.title) ?? 0) + i.amount)
  }
  return { total: inMonth.reduce((s, i) => s + i.amount, 0), count: inMonth.length, byCat, byMerchant }
}

// ---- server -------------------------------------------------------------------------------------

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }] })

const CATEGORY_IDS = CATEGORIES.map((cat) => cat.id) as [string, ...string[]]
const categoryHelp = CATEGORIES.map((cat) => `${cat.id} (${cat.label})`).join(', ')

const INSTRUCTIONS = `Splitter splits bills between friends (like Splitwise) and tracks personal spending from bank alert emails.
- Groups have members; expenses record who paid and how it is split; balances say who owes whom. "You"/"me" is the signed-in user.
- Amounts in tool inputs are in major units (e.g. 450.50 rupees). Dates are YYYY-MM-DD in India time.
- Money changes (add_expense, split_transaction, record_payment, delete_expense) show up on everyone's phone in that group. Confirm details with the user before calling them unless they were explicit.
- Use get_group or list_groups first to see member names; refer to members by name.`

export const buildServer = (c: Ctx) => {
  const server = new McpServer({ name: 'splitter', version: '1.0.0' }, { instructions: INSTRUCTIONS })

  /** Wraps a tool: rate limit, friendly errors. */
  const run =
    <A>(fn: (args: A) => Promise<unknown>) =>
    async (args: A) => {
      if (!(await rateLimit(c.env, `mcp:${c.userId}`, 600, 3600e3))) return { ...json({ error: 'Too many requests. Wait a few minutes.' }), isError: true }
      try {
        return json(await fn(args))
      } catch (e) {
        const msg = e instanceof ToolError || e instanceof SplitError ? e.message : userMessage(e)
        if (!msg) console.error('mcp tool failed', e)
        return { ...json({ error: msg ?? 'Something went wrong. Try again.' }), isError: true }
      }
    }

  const read = { readOnlyHint: true, openWorldHint: false }
  // read-only connections (the user unticked "Allow changes") don't see the write tools at all
  const writeTool: typeof server.registerTool = (...args) => (c.canWrite ? server.registerTool(...args) : (undefined as never))
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

  server.registerTool(
    'get_overview',
    { title: 'Overview', description: "The user's money at a glance: spending this month vs last month, and what they owe / are owed across all groups.", inputSchema: {}, annotations: read },
    run(async () => {
      const ym = monthOf(Date.now())
      const { items, profile, groups } = await spendItems(c, monthBounds(prevMonth(ym)).start, monthBounds(ym).end)
      const now = monthSummary(items, ym)
      const before = monthSummary(items, prevMonth(ym))
      let owed = 0
      let owe = 0
      for (const g of groups) (g.summary.myNet > 0 ? (owed += g.summary.myNet) : (owe -= g.summary.myNet))
      return {
        name: profile?.name ?? null,
        this_month: { month: ym, spent: money(now.total), transactions: now.count },
        last_month: { month: prevMonth(ym), spent: money(before.total) },
        you_are_owed: money(owed),
        you_owe: money(owe),
        groups: groups.map((g) => ({ name: g.info.name, id: g.id, balance: balanceView(g).your_balance })),
      }
    }),
  )

  server.registerTool(
    'list_groups',
    { title: 'List groups', description: 'Groups the user is in, with members and the user\'s balance in each.', inputSchema: {}, annotations: read },
    run(async () => {
      const groups = await myGroups(c)
      const loaded = await Promise.all(groups.map((g) => loadGroup(c, g.id).catch(() => null)))
      return loaded
        .filter((g): g is Group => g !== null)
        .map((g) => ({
          id: g.id,
          name: g.info.name,
          kind: g.info.kind,
          currency: g.info.currency,
          members: g.live.map((m) => memberName(g, m.id)),
          total_spent: money(g.summary.totalSpend, g.info.currency),
          your_balance: balanceView(g).your_balance,
        }))
    }),
  )

  server.registerTool(
    'get_group',
    {
      title: 'Group details',
      description: 'One group: members and their balances, the fewest payments to settle up, and the latest expenses.',
      inputSchema: { group: z.string().describe('Group name or id'), recent: z.number().int().min(0).max(50).default(10).describe('How many recent expenses to include') },
      annotations: read,
    },
    run(async ({ group, recent }: { group: string; recent: number }) => {
      const g = await loadGroup(c, (await resolveGroup(c, group)).id)
      return {
        id: g.id,
        name: g.info.name,
        currency: g.info.currency,
        total_spent: money(g.summary.totalSpend, g.info.currency),
        ...balanceView(g),
        recent_expenses: recent ? (await groupExpenses(c, g, { limit: recent })).rows.map(strip) : [],
      }
    }),
  )

  server.registerTool(
    'list_group_expenses',
    {
      title: 'Group expenses',
      description: 'Expenses in a group, newest first, optionally filtered by text or date range. Use the returned id with delete_expense.',
      inputSchema: {
        group: z.string().describe('Group name or id'),
        search: z.string().optional().describe('Matches description, category or who paid'),
        from: z.string().optional().describe('YYYY-MM-DD, inclusive'),
        to: z.string().optional().describe('YYYY-MM-DD, inclusive'),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: read,
    },
    run(async (a: { group: string; search?: string; from?: string; to?: string; limit: number; offset: number }) => {
      const g = await loadGroup(c, (await resolveGroup(c, a.group)).id)
      const q = a.search?.trim().toLowerCase()
      const r = await groupExpenses(c, g, {
        from: a.from ? dayStart(a.from) : undefined,
        to: a.to ? dayStart(a.to) + 864e5 : undefined,
        keep: q ? (e) => `${e.description} ${e.category} ${e.paid_by}`.toLowerCase().includes(q) : undefined,
        offset: a.offset,
        limit: a.limit,
      })
      return { expenses: r.rows.map(strip), has_more: r.more }
    }),
  )

  server.registerTool(
    'list_transactions',
    {
      title: 'Bank transactions',
      description: "The user's own card / UPI / bank transactions (imported from bank alert emails or added by hand), newest first. Use the id with split_transaction or set_transaction_category.",
      inputSchema: {
        search: z.string().optional().describe('Matches merchant, account or note'),
        from: z.string().optional().describe('YYYY-MM-DD, inclusive'),
        to: z.string().optional().describe('YYYY-MM-DD, inclusive'),
        category: z.enum(CATEGORY_IDS).optional(),
        only: z.enum(['spends', 'money_in', 'unsplit']).optional().describe('spends: money out; money_in: credits; unsplit: spends not yet split with a group'),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: read,
    },
    run(async (a: { search?: string; from?: string; to?: string; category?: string; only?: 'spends' | 'money_in' | 'unsplit'; limit: number; offset: number }) => {
      const q = a.search?.trim().toLowerCase()
      const r = await scan<Txn>(c, userScopeOf(c), 'transactions', {
        from: a.from ? dayStart(a.from) : undefined,
        to: a.to ? dayStart(a.to) + 864e5 : undefined,
        keep: (t) =>
          t.deletedAt === null &&
          (!a.category || t.category === a.category) &&
          (!q || `${t.merchant} ${t.accountLabel} ${t.note ?? ''}`.toLowerCase().includes(q)) &&
          (a.only === 'spends' ? t.direction === 'debit' : a.only === 'money_in' ? t.direction === 'credit' : a.only === 'unsplit' ? t.direction === 'debit' && (t.status === 'new' || t.status === 'personal') : true),
        offset: a.offset,
        limit: a.limit,
      })
      return {
        has_more: r.more,
        transactions: r.rows.map((t) => ({
          id: t.id,
          date: dayOf(t.occurredAt),
          merchant: t.merchant,
          amount: `${t.direction === 'credit' ? '+' : ''}${money(t.amount, t.currency)}`,
          category: categoryOf(t.category).label,
          account: t.accountLabel,
          status: t.status === 'split' ? `split${t.myShare !== null ? `, your share ${money(t.myShare, t.currency)}` : ''}` : t.status,
          note: t.note,
        })),
      }
    }),
  )

  server.registerTool(
    'spending_summary',
    {
      title: 'Spending summary',
      description: "How much the user spent in a month, by category (with budgets) and top places. Counts personal spends plus the user's share of group expenses, like the app's Home screen. Excludes transfers, card bill payments, investments and income.",
      inputSchema: { month: z.string().optional().describe('YYYY-MM, default this month') },
      annotations: read,
    },
    run(async ({ month }: { month?: string }) => {
      const ym = month ?? monthOf(Date.now())
      const { items, budgets } = await spendItems(c, monthBounds(prevMonth(ym)).start, monthBounds(ym).end)
      const s = monthSummary(items, ym)
      const prev = monthSummary(items, prevMonth(ym))
      const budgetOf = new Map(budgets.map((b) => [b.category, b.amount]))
      return {
        month: ym,
        total: money(s.total),
        previous_month_total: money(prev.total),
        spends: s.count,
        by_category: [...s.byCat.entries()]
          .sort((x, y) => y[1] - x[1])
          .map(([id, amount]) => ({
            category: categoryOf(id).label,
            spent: money(amount),
            share: s.total ? `${Math.round((amount / s.total) * 100)}%` : '0%',
            ...(budgetOf.has(id) ? { budget: money(budgetOf.get(id)!), over_budget: amount > budgetOf.get(id)! } : {}),
          })),
        top_places: [...s.byMerchant.entries()]
          .sort((x, y) => y[1] - x[1])
          .slice(0, 8)
          .map(([name, amount]) => ({ name, spent: money(amount) })),
      }
    }),
  )

  writeTool(
    'add_expense',
    {
      title: 'Add a group expense',
      description: `Add an expense to a group. Everyone in the group sees it. By default the user paid and it is split equally between all members. Categories: ${categoryHelp}.`,
      inputSchema: {
        group: z.string().describe('Group name or id'),
        description: z.string().min(1).max(120),
        amount: z.number().positive().describe('Total, in major units (e.g. 1250.50)'),
        paid_by: z.string().default('me').describe('Member name who paid the whole amount ("me" for the user)'),
        split_between: z.array(z.string()).optional().describe('Member names sharing it; default everyone in the group'),
        split: z.enum(['equal', 'exact', 'percent', 'shares']).default('equal'),
        values: z.record(z.string(), z.number()).optional().describe('For exact (amounts), percent (must total 100) or shares (weights): member name → number'),
        category: z.enum(CATEGORY_IDS).optional().describe('Default: guessed from the description'),
        date: z.string().optional().describe('YYYY-MM-DD, default today'),
        note: z.string().max(500).optional(),
      },
      annotations: write,
    },
    run(async (a: { group: string; description: string; amount: number; paid_by: string; split_between?: string[]; split: SplitType; values?: Record<string, number>; category?: string; date?: string; note?: string }) => {
      const g = await loadGroup(c, (await resolveGroup(c, a.group)).id)
      if (!g.me) throw new ToolError('You are not a member of this group')
      const currency = g.info.currency
      const total = toMinor(a.amount, currency)
      const payer = resolveMember(g, a.paid_by)
      let participants: { id: string; value?: number }[]
      if (a.split === 'equal') {
        participants = (a.split_between?.length ? a.split_between.map((n) => resolveMember(g, n)) : g.live.map((m) => m.id)).map((id) => ({ id }))
      } else {
        if (!a.values || !Object.keys(a.values).length) throw new ToolError(`A ${a.split} split needs "values" for each member`)
        participants = Object.entries(a.values).map(([name, v]) => ({ id: resolveMember(g, name), value: a.split === 'exact' ? toMinor(v, currency) : v }))
      }
      const ids = participants.map((p) => p.id)
      if (new Set(ids).size !== ids.length) throw new ToolError('A member is listed twice')
      const shares = computeShares(total, a.split, participants)
      const weight = new Map(participants.map((p) => [p.id, a.split === 'percent' || a.split === 'shares' ? (p.value ?? null) : null]))
      const now = Date.now()
      const spentAt = a.date && a.date !== dayOf(now) ? dayStart(a.date) + 12 * 3600e3 : now
      if (spentAt > now + 864e5) throw new ToolError('The date is in the future')
      const id = newId(16)
      await commitGroup(c, g.id, [
        ev(
          groupEvents.expenseAdded({
            id,
            description: a.description.trim(),
            amount: total,
            currency,
            category: a.category ?? categorize(a.description),
            spentAt,
            splitType: a.split,
            note: a.note?.trim() || null,
            payers: [{ memberId: payer, amount: total }],
            shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: weight.get(s.id) ?? null })),
            merchantKey: merchantKey(a.description),
            sourceTxnId: null,
            actor: g.me,
            at: now,
          }),
        ),
      ])
      return {
        added: { id, group: g.info.name, description: a.description.trim(), amount: money(total, currency), date: dayOf(spentAt), paid_by: memberName(g, payer) },
        split: shares.map((s) => `${memberName(g, s.id)} ${money(s.amount, currency)}`),
      }
    }),
  )

  writeTool(
    'split_transaction',
    {
      title: 'Split a bank transaction',
      description: 'Turn one of the user\'s bank transactions (from list_transactions) into a group expense they paid, split equally. Marks the transaction as split so it is not counted twice.',
      inputSchema: {
        transaction_id: z.string(),
        group: z.string().describe('Group name or id'),
        split_between: z.array(z.string()).optional().describe('Member names; default everyone in the group'),
        description: z.string().max(120).optional().describe('Default: the merchant name'),
      },
      annotations: write,
    },
    run(async (a: { transaction_id: string; group: string; split_between?: string[]; description?: string }) => {
      const txn = await getTxn(c, a.transaction_id)
      if (!txn) throw new ToolError('No transaction with that id. Use list_transactions to find it.')
      if (txn.direction !== 'debit') throw new ToolError('Only money you spent can be split')
      if (txn.status === 'split') throw new ToolError('That transaction is already split')
      const g = await loadGroup(c, (await resolveGroup(c, a.group)).id)
      if (!g.me) throw new ToolError('You are not a member of this group')
      if (txn.currency !== g.info.currency) throw new ToolError(`That group uses ${g.info.currency}, the transaction is in ${txn.currency}`)
      const ids = a.split_between?.length ? a.split_between.map((n) => resolveMember(g, n)) : g.live.map((m) => m.id)
      const shares = computeShares(txn.amount, 'equal', ids.map((id) => ({ id })))
      const now = Date.now()
      const expenseId = newId(16)
      const description = a.description?.trim() || txn.merchant
      await commitGroup(c, g.id, [
        ev(
          groupEvents.expenseAdded({
            id: expenseId,
            description,
            amount: txn.amount,
            currency: txn.currency,
            category: txn.category,
            spentAt: txn.occurredAt,
            splitType: 'equal',
            note: null,
            payers: [{ memberId: g.me, amount: txn.amount }],
            shares: shares.map((s) => ({ memberId: s.id, amount: s.amount, weight: null })),
            merchantKey: merchantKey(description),
            sourceTxnId: txn.id,
            actor: g.me,
            at: now,
          }),
        ),
      ])
      const myShare = shares.find((s) => s.id === g.me)?.amount ?? 0
      await commitUser(c, [ev(userEvents.txnSplit({ id: txn.id, groupId: g.id, expenseId, myShare, at: now }))])
      return { split: { expense_id: expenseId, group: g.info.name, amount: money(txn.amount, txn.currency), your_share: money(myShare, txn.currency) }, between: shares.map((s) => `${memberName(g, s.id)} ${money(s.amount, txn.currency)}`) }
    }),
  )

  writeTool(
    'record_payment',
    {
      title: 'Record a payment (settle up)',
      description: 'Record that one member paid another back, outside Splitter (cash, UPI, bank). The user must be the payer or the receiver.',
      inputSchema: {
        group: z.string().describe('Group name or id'),
        from: z.string().describe('Who paid (member name, or "me")'),
        to: z.string().describe('Who received it (member name, or "me")'),
        amount: z.number().positive().describe('In major units'),
        method: z.enum(['upi', 'cash', 'bank', 'other']).default('upi'),
        note: z.string().max(200).optional(),
      },
      annotations: write,
    },
    run(async (a: { group: string; from: string; to: string; amount: number; method: 'upi' | 'cash' | 'bank' | 'other'; note?: string }) => {
      const g = await loadGroup(c, (await resolveGroup(c, a.group)).id)
      if (!g.me) throw new ToolError('You are not a member of this group')
      const from = resolveMember(g, a.from)
      const to = resolveMember(g, a.to)
      if (from === to) throw new ToolError('Payer and receiver are the same person')
      if (from !== g.me && to !== g.me) throw new ToolError('You can only record payments you made or received')
      const amount = toMinor(a.amount, g.info.currency)
      const now = Date.now()
      await commitGroup(c, g.id, [
        ev(groupEvents.settlementRecorded({ id: newId(16), from, to, amount, currency: g.info.currency, method: a.method, note: a.note?.trim() || null, settledAt: now, actor: g.me, at: now })),
      ])
      const after = await loadGroup(c, g.id)
      return { recorded: `${memberName(g, from)} paid ${memberName(g, to)} ${money(amount, g.info.currency)}`, your_balance_now: balanceView(after).your_balance }
    }),
  )

  writeTool(
    'delete_expense',
    {
      title: 'Delete a group expense',
      description: 'Delete an expense (id from get_group or list_group_expenses). Allowed for whoever added it, anyone in it, or the group creator. Everyone in the group sees the change.',
      inputSchema: { group: z.string().describe('Group name or id'), expense_id: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    run(async (a: { group: string; expense_id: string }) => {
      const g = await loadGroup(c, (await resolveGroup(c, a.group)).id)
      if (!g.me) throw new ToolError('You are not a member of this group')
      const e = (await getRows<GroupExpense>(c.env, `g:${g.id}`, 'expenses', [a.expense_id])).find((x) => x.deletedAt === null)
      if (!e) throw new ToolError('No expense with that id in this group')
      await commitGroup(c, g.id, [ev(groupEvents.expenseDeleted({ id: e.id, actor: g.me, at: Date.now() }))])
      return { deleted: { id: e.id, description: e.description, amount: money(e.amount, e.currency), date: dayOf(e.spentAt) } }
    }),
  )

  writeTool(
    'set_transaction_category',
    {
      title: 'Recategorise a transaction',
      description: `Change a bank transaction's category. With always_for_merchant, every transaction from that merchant uses it from now on. Categories: ${categoryHelp}.`,
      inputSchema: { transaction_id: z.string(), category: z.enum(CATEGORY_IDS), always_for_merchant: z.boolean().default(false) },
      annotations: { ...write, idempotentHint: true },
    },
    run(async (a: { transaction_id: string; category: string; always_for_merchant: boolean }) => {
      const txn = await getTxn(c, a.transaction_id)
      if (!txn) throw new ToolError('No transaction with that id. Use list_transactions to find it.')
      const at = Date.now()
      await commitUser(c, [a.always_for_merchant ? ev(userEvents.ruleSet({ merchantKey: txn.merchantKey, category: a.category, at })) : ev(userEvents.txnEdited({ id: txn.id, category: a.category, at }))])
      return { updated: { merchant: txn.merchant, category: categoryOf(a.category).label, applies_to: a.always_for_merchant ? `every ${txn.merchant} transaction` : 'this transaction' } }
    }),
  )

  writeTool(
    'add_spend',
    {
      title: 'Add a personal spend',
      description: `Log something the user paid for themselves that did not come from a bank alert (cash, etc.). Not shared with anyone. Categories: ${categoryHelp}.`,
      inputSchema: {
        merchant: z.string().min(1).max(80).describe('Where or what'),
        amount: z.number().positive().describe('In major units'),
        category: z.enum(CATEGORY_IDS).optional().describe('Default: guessed from the merchant'),
        date: z.string().optional().describe('YYYY-MM-DD, default today'),
        note: z.string().max(200).optional(),
      },
      annotations: write,
    },
    run(async (a: { merchant: string; amount: number; category?: string; date?: string; note?: string }) => {
      const currency = (await readUserSmall(c)).profile?.currency ?? 'INR'
      const amount = toMinor(a.amount, currency)
      const now = Date.now()
      const occurredAt = a.date && a.date !== dayOf(now) ? dayStart(a.date) + 12 * 3600e3 : now
      if (occurredAt > now + 864e5) throw new ToolError('The date is in the future')
      const id = `man_${newId(16)}`
      const category = a.category ?? categorize(a.merchant)
      await commitUser(c, [
        ev(
          userEvents.txnImported({
            id,
            source: 'manual',
            amount,
            currency,
            direction: 'debit',
            merchant: a.merchant.trim(),
            merchantKey: merchantKey(a.merchant),
            vpa: null,
            isP2P: false,
            category,
            accountLabel: 'Cash / manual',
            channel: 'other',
            occurredAt,
            note: a.note?.trim() || null,
            at: now,
          }),
        ),
        ev(userEvents.txnStatusSet({ id, status: 'personal', at: now })),
      ])
      return { added: { id, merchant: a.merchant.trim(), amount: money(amount, currency), category: categoryOf(category).label, date: dayOf(occurredAt) } }
    }),
  )

  return server
}

/** The /mcp handler (behind OAuth): `ctx.props` is what the user approved on the consent screen. */
export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: McpProps; auth?: { scope: string[] } }) {
    const userId = ctx.props?.userId
    if (!userId || !(await getUser(env, userId))) return new Response('Unauthorized', { status: 401 })
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    const server = buildServer({ env, userId, canWrite: ctx.auth?.scope.includes('splitter:write') ?? false })
    await server.connect(transport)
    try {
      return await transport.handleRequest(request)
    } finally {
      ctx.waitUntil(server.close())
    }
  },
}
