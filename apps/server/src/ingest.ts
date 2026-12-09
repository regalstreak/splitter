import {
  categorize,
  CATEGORIES,
  formatMoney,
  looksLikeTransaction,
  merchantKey,
  parseAmount,
  parseTransactionEmail,
  suggestGroup,
  type ParsedTxn,
  type SplitHints,
} from '@splitter/core'

import { getUser } from './db.ts'
import type { Env } from './env.ts'
import { sendPush } from './push.ts'
import { sha256Hex } from './security.ts'

/** Shape delivered to the app and committed as a `v1.TxnImported` event (minus `at`). */
export type InboxTxn = {
  id: string
  source: string
  amount: number
  currency: string
  direction: 'debit' | 'credit'
  merchant: string
  merchantKey: string
  vpa: string | null
  isP2P: boolean
  category: string
  accountLabel: string
  channel: string
  occurredAt: number
  note: string | null
}

export type RawEmail = {
  messageId: string
  from: string
  subject: string
  text?: string
  html?: string
  date: number
  source: 'gmail' | 'forward' | 'dev'
}

export type IngestResult =
  | { status: 'imported'; txn: InboxTxn; parser: string; notified: number }
  | { status: 'duplicate' | 'not_transaction' | 'unparsed'; reason?: string }

const NO_NOTIFY = new Set(['card_payment', 'investments', 'income'])

export const ingestEmail = async (env: Env, userId: string, email: RawEmail, opts: { notify: boolean }): Promise<IngestResult> => {
  let parsed = parseTransactionEmail(email)
  if (!parsed && looksLikeTransaction(email.subject, email.text ?? '') && (await underDailyLimit(env, `llm:${userId}`, LLM_DAILY_LIMIT))) parsed = await llmParse(env, email)
  if (!parsed) return { status: 'not_transaction' }

  const id = `mail_${(await sha256Hex(`${userId}|${email.messageId}`)).slice(0, 24)}`

  // Soft de-dupe: banks often send two alerts for one payment (e.g. UPI app + bank).
  const dupe = await env.DB.prepare(
    'SELECT id FROM inbox WHERE user_id = ? AND amount = ? AND direction = ? AND ABS(occurred_at - ?) < 300000 AND (last4 IS ? OR last4 IS NULL OR ? IS NULL) AND message_id != ? LIMIT 1',
  )
    .bind(userId, parsed.amount, parsed.direction, parsed.occurredAt, parsed.account.last4 ?? null, parsed.account.last4 ?? null, email.messageId)
    .first()
  if (dupe) return { status: 'duplicate', reason: 'similar transaction already imported' }

  const txn: InboxTxn = {
    id,
    source: email.source,
    amount: parsed.amount,
    currency: parsed.currency,
    direction: parsed.direction,
    merchant: parsed.merchant,
    merchantKey: parsed.merchantKey,
    vpa: parsed.vpa ?? null,
    isP2P: parsed.isPersonToPerson,
    category: parsed.category,
    accountLabel: parsed.account.label,
    channel: parsed.channel,
    occurredAt: parsed.occurredAt,
    note: null,
  }

  const now = Date.now()
  const inserted = await env.DB.prepare(
    'INSERT OR IGNORE INTO inbox (id, user_id, source, message_id, txn_json, amount, direction, last4, occurred_at, created_at, notified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, userId, email.source, email.messageId, JSON.stringify(txn), txn.amount, txn.direction, parsed.account.last4 ?? null, txn.occurredAt, now, opts.notify ? null : now)
    .run()
  if (inserted.meta.changes === 0) return { status: 'duplicate', reason: 'message already imported' }

  let notified = 0
  if (opts.notify) {
    notified = await notifyTxn(env, userId, txn)
    await env.DB.prepare('UPDATE inbox SET notified_at = ? WHERE id = ?').bind(Date.now(), id).run()
  }
  return { status: 'imported', txn, parser: parsed.parser, notified }
}

export const notifyTxn = async (env: Env, userId: string, txn: InboxTxn) => {
  const user = await getUser(env, userId)
  if (!user) return 0
  const threshold = txn.currency === 'INR' ? user.notify_min_amount : 0
  const amount = formatMoney(txn.amount, txn.currency)
  if (txn.direction === 'credit') {
    if (!txn.isP2P) return 0
    return sendPush(env, userId, {
      title: `${amount} from ${txn.merchant}`,
      body: 'Money in. Was this someone paying you back?',
      data: { type: 'txn', txn },
      categoryId: 'txn_credit',
    })
  }
  if (txn.amount < threshold || NO_NOTIFY.has(txn.category)) return 0

  const hints = user.hints_json ? (JSON.parse(user.hints_json) as SplitHints) : null
  const suggestion = suggestGroup(hints, txn.merchantKey)
  const title = txn.isP2P ? `${amount} paid to ${txn.merchant}` : `${amount} at ${txn.merchant}`
  const where = txn.accountLabel ? `${txn.accountLabel} · ` : ''
  const body = suggestion
    ? `${where}Split with ${suggestion.groupName}?`
    : `${where}Split it, or keep it as yours`
  return sendPush(env, userId, {
    title,
    body,
    data: { type: 'txn', txn, suggestion },
    categoryId: suggestion ? `txn_${suggestion.groupId}` : 'txn',
  })
}

// ---- LLM fallback (Cloudflare Workers AI, optional) ------------------------------------------

const LLM_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
const LLM_DAILY_LIMIT = 25

/** Per-user daily budget for expensive work. Increments and returns whether still within the limit. */
const underDailyLimit = async (env: Env, key: string, limit: number) => {
  const day = new Date().toISOString().slice(0, 10)
  const row = await env.DB.prepare(
    'INSERT INTO usage_counters (key, day, count) VALUES (?1, ?2, 1) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN usage_counters.day = ?2 THEN usage_counters.count + 1 ELSE 1 END, day = ?2 RETURNING count',
  )
    .bind(key, day)
    .first<{ count: number }>()
  return (row?.count ?? 1) <= limit
}

const llmParse = async (env: Env, email: RawEmail): Promise<ParsedTxn | null> => {
  if (!env.AI) return null
  const text = `${email.subject}\n${email.text ?? ''}`.slice(0, 2500)
  try {
    const out = (await env.AI.run(LLM_MODEL, {
      messages: [
        {
          role: 'system',
          content:
            'Extract the single completed card/bank/UPI transaction from this Indian bank alert email. Ignore OTPs, statements, offers, failed or declined transactions (return is_transaction=false). Amount as a decimal string without separators.',
        },
        { role: 'user', content: text },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          type: 'object',
          properties: {
            is_transaction: { type: 'boolean' },
            amount: { type: 'string' },
            currency: { type: 'string' },
            direction: { type: 'string', enum: ['debit', 'credit'] },
            merchant: { type: 'string' },
            last4: { type: 'string' },
            is_person: { type: 'boolean' },
          },
          required: ['is_transaction', 'amount', 'direction', 'merchant'],
        },
      },
    })) as { response?: unknown }
    const r = (typeof out.response === 'string' ? JSON.parse(out.response) : out.response) as {
      is_transaction: boolean
      amount: string
      currency?: string
      direction: 'debit' | 'credit'
      merchant: string
      last4?: string
      is_person?: boolean
    }
    if (!r?.is_transaction) return null
    const currency = (r.currency || 'INR').toUpperCase()
    const amount = parseAmount(r.amount, currency)
    if (!amount) return null
    const merchant = r.merchant.trim().slice(0, 60) || 'Unknown'
    const isP2P = Boolean(r.is_person)
    const category = categorize(merchant, { isPersonToPerson: isP2P, direction: r.direction })
    return {
      amount,
      currency,
      direction: r.direction,
      merchant,
      merchantKey: merchantKey(merchant),
      isPersonToPerson: isP2P,
      account: { bank: 'Unknown', kind: 'unknown', last4: r.last4, label: r.last4 ? `••${r.last4}` : '' },
      channel: 'other',
      occurredAt: email.date,
      category: CATEGORIES.some((c) => c.id === category) ? category : 'other',
      parser: 'llm',
    }
  } catch (e) {
    console.error('llm parse failed', e)
    return null
  }
}
