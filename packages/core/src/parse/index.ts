import { categorize, merchantKey } from '../categorize.ts'
import type { CategoryId } from '../categories.ts'
import { parseAmount } from '../money.ts'
import { detectBank } from './banks.ts'
import { htmlToText, normalize, prettyName } from './text.ts'

export { BANKS, detectBank, gmailBankQuery, isBankSender } from './banks.ts'
export { htmlToText } from './text.ts'

export type EmailInput = {
  from: string
  subject: string
  text?: string
  html?: string
  /** Email Date header, epoch ms. Used when the body has no usable date. */
  date: number
}

export type Channel = 'card' | 'upi' | 'netbanking' | 'atm' | 'imps' | 'neft' | 'wallet' | 'other'

export type ParsedTxn = {
  /** Positive, minor units. */
  amount: number
  currency: string
  direction: 'debit' | 'credit'
  merchant: string
  merchantKey: string
  vpa?: string
  isPersonToPerson: boolean
  account: { bank: string; kind: 'card' | 'account' | 'unknown'; last4?: string; label: string }
  channel: Channel
  occurredAt: number
  reference?: string
  category: CategoryId
  parser: string
}

/** Emails that mention amounts but are not completed transactions. */
const NOT_A_TXN =
  /\bOTP\b|one[- ]time password|verification code|is your (?:code|password)|declined|\bfailed\b|unsuccessful|could not be (?:processed|completed)|has been blocked|statement (?:is |has been )?(?:ready|generated|attached)|e-?statement|minimum amount due|total amount due|payment (?:is )?due|due date|reminder|e-?mandate (?:has been )?(?:registered|created|set ?up)|standing instruction (?:registered|created)|will be debited|scheduled|upcoming|pre-?approved|offer|eligible|apply now|reward points? (?:credited|earned)/i

const CURRENCY_TOKEN = String.raw`(?:Rs\.?|INR|₹|USD|US\$|EUR|€|GBP|£|SGD|AED|THB|JPY|AUD|CAD|CHF|MYR|IDR|VND|LKR)`
const AMOUNT_RE = new RegExp(String.raw`(${CURRENCY_TOKEN})\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)`, 'gi')
const CURRENCY_MAP: Record<string, string> = { RS: 'INR', 'RS.': 'INR', INR: 'INR', '₹': 'INR', US$: 'USD', $: 'USD', '€': 'EUR', '£': 'GBP' }

const DEBIT_RE = /\b(debited|spent|charged|withdrawn|used for|used at|using your|has been used|purchase|paid|deducted|sent|debit by|debit of|transaction of|transaction amount|txn of)\b/i
const CREDIT_RE = /\b(credited to your|has been credited|is credited|successfully credited|received|refund(?:ed)?|reversed|reversal|deposited)\b/i

const findAmount = (text: string): { amount: number; currency: string; index: number } | null => {
  AMOUNT_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = AMOUNT_RE.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 28), m.index)
    if (/(bal(?:ance)?|limit|avl|available|outstanding|due)[^0-9]{0,18}$/i.test(before)) continue
    const token = m[1]!.toUpperCase()
    const currency = CURRENCY_MAP[token] ?? token
    const amount = parseAmount(m[2]!, currency)
    if (amount && amount > 0) return { amount, currency, index: m.index }
  }
  // SBI-style "debited by 750.0" without a currency token
  const bare = /(?:debited|credited) (?:by|with|for)\s+([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/i.exec(text)
  if (bare) {
    const amount = parseAmount(bare[1]!, 'INR')
    if (amount && amount > 0) return { amount, currency: 'INR', index: bare.index }
  }
  return null
}

const VPA_RE = /\b([a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,20})\b(?![.-]?[a-z0-9]*\.[a-z])/i

const STOP = String.raw`(?=\s+(?:on|dated|via|using|for|with|at\s+\d|ref|txn|transaction|info|upi|avl|available|is|has|from|vide|\(|-)\b|\s*[.,;(]\s|\s*\.?$|\s*\n)`

const MERCHANT_PATTERNS: { re: RegExp; group: number; vpaGroup?: number }[] = [
  { re: /merchant(?: name)?\s*[:\-]\s*([^\n]+?)(?=\s+(?:axis bank|card|date|amount|available|on)\b|\s*\n|$)/i, group: 1 },
  { re: /(?:to|towards|by|from)\s+VPA\s+(\S+?)\s+\(([^)]{2,60})\)/i, group: 2, vpaGroup: 1 },
  { re: /(?:to|towards|by|from)\s+VPA\s+(\S+?)\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,60}?)\s+on\b/i, group: 2, vpaGroup: 1 },
  { re: /(?:to|towards|by|from)\s+VPA\s+(\S+)/i, group: 1, vpaGroup: 1 },
  { re: /credited to (?:the )?(?:account|a\/c) ending\s+[x*•]*(\d{3,6})/i, group: 1 },
  { re: new RegExp(String.raw`\bat\s+(?!\d)([A-Za-z0-9*][^\n]{1,60}?)${STOP}`, 'i'), group: 1 },
  { re: /UPI\/(?:P2[AMP]\/)?\d{6,}\/([^/\n]+?)(?=\/|\.\s|\s{2,}|\n|$)/i, group: 1 },
  { re: /\bInfo\b\s*:?\s*([^\n;]+?)(?=\.\s|\.?$|\n|;)/i, group: 1 },
  { re: new RegExp(String.raw`\btowards\s+([^\n]{2,60}?)${STOP}`, 'i'), group: 1 },
  { re: /;\s*([A-Za-z][A-Za-z .&'-]{1,60}?)\s+credited\b/i, group: 1 },
  { re: /\btrf to\s+([^\n]{2,60}?)(?=\s+Ref|\s*\.|\n|$)/i, group: 1 },
  { re: new RegExp(String.raw`\bto\s+(?!your\b|(?:a\/c|account|card)\b)([A-Za-z0-9@._-][^\n]{1,60}?)${STOP}`, 'i'), group: 1 },
  { re: new RegExp(String.raw`\bfrom\s+(?!your\b|(?:a\/c|account|card)\b)([A-Za-z][^\n]{1,60}?)${STOP}`, 'i'), group: 1 },
]

const cleanMerchant = (raw: string) => {
  // "UPI/P2M/123456/MERCHANT" style → last meaningful segment
  if (/\//.test(raw)) {
    const parts = raw.split('/').map((x) => x.trim()).filter((x) => x && !/^\d+$/.test(x) && !/^(UPI|P2[AMP]|IMPS|NEFT|POS)$/i.test(x))
    if (parts.length) raw = parts[parts.length - 1]!
  }
  let s = raw
    .replace(/\s+/g, ' ')
    .replace(/^(?:PYU|PAYU|RSP|RAZ|RAZORPAY|CAS|CCA|BDK|PG|SQ|TST|PP|PTM|PAYTM|PHONEPE|IND|CASHFREE|CF|EBS|JUSPAY|BILLDESK|AMZ|GPAY)\s*\*\s*/i, '')
    .replace(/^(?:UPI|POS|ECOM|IMPS|NEFT|ACH|BIL|MB|IB)[-/ ]+/i, '')
    .replace(/\s*\*+\s*/g, ' ')
    .replace(/\b\d{8,}\b/g, ' ')
    .replace(/\s+(?:PVT\.?|PRIVATE)?\s*(?:LTD\.?|LIMITED)\.?$/i, '')
    .replace(/[\s.,;:-]+$/, '')
    .replace(/^[\s.,;:-]+/, '')
    .trim()
  const vpa = VPA_RE.exec(s)
  if (vpa && vpa[0].length === s.length) {
    // bare VPA → use its handle as a name ("swiggy@ybl" → "Swiggy")
    s = s.split('@')[0]!.replace(/[._-]+/g, ' ')
  }
  return s
}

const isPersonName = (name: string, vpa?: string) => {
  if (vpa && /^\d{10}(@|$)/.test(vpa)) return true
  if (/\b(LTD|LIMITED|PVT|PRIVATE|STORE|MART|BANK|TECHNOLOG|SERVICES|ENTERPRISE|TRAVEL|FOODS?|RESTAURANT|CAFE|INDIA|RETAIL|PAY|HOTEL|SOLUTIONS|INDUSTRIES|COMMERCE|ONLINE|AGENC|TRADERS|MEDICAL|PHARMA)\b/i.test(name)) return false
  const words = name.trim().split(/\s+/)
  return words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Za-z.]+$/.test(w))
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 }
const IST_OFFSET_MS = 5.5 * 3600 * 1000

const fixYear = (y: number) => (y < 100 ? 2000 + y : y)

/** Parse the first date (+ optional time) in the text, interpreting it as IST. */
export const findDate = (text: string): number | null => findDateDetail(text)?.value ?? null

/** Like findDate, plus whether the text gave a time (otherwise the time is noon IST). */
const findDateDetail = (text: string): { value: number; hasTime: boolean } | null => {
  const time = (rest: string) => {
    const t = /^[^\d\n]{0,12}?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i.exec(rest)
    if (!t) return { h: 12, m: 0, s: 0, found: false }
    let h = Number(t[1])
    if (t[4]) h = (h % 12) + (t[4].toLowerCase() === 'pm' ? 12 : 0)
    return { h, m: Number(t[2]), s: Number(t[3] ?? 0), found: true }
  }
  const make = (y: number, mo: number, d: number, rest: string) => {
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return null
    const { h, m, s, found } = time(rest)
    return { value: Date.UTC(fixYear(y), mo, d, h, m, s) - IST_OFFSET_MS, hasTime: found }
  }
  const patterns: [RegExp, (m: RegExpExecArray) => [number, number, number]][] = [
    [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => [Number(m[1]), Number(m[2]) - 1, Number(m[3])]],
    [/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/, (m) => [Number(m[3]), Number(m[2]) - 1, Number(m[1])]],
    [/\b(\d{1,2})[- ]?([A-Za-z]{3,4})[a-z]*[-, ]+?(\d{2,4})\b/, (m) => [Number(m[3]), MONTHS[m[2]!.toLowerCase().slice(0, m[2]!.toLowerCase() === 'sept' ? 4 : 3)] ?? -1, Number(m[1])]],
    [/\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/, (m) => [Number(m[3]), MONTHS[m[1]!.toLowerCase().slice(0, 3)] ?? -1, Number(m[2])]],
  ]
  let best: { index: number; value: number; hasTime: boolean } | null = null
  for (const [re, pick] of patterns) {
    const m = re.exec(text)
    if (!m) continue
    const [y, mo, d] = pick(m)
    const made = make(y, mo, d, text.slice(m.index + m[0].length))
    if (made !== null && (!best || m.index < best.index)) best = { index: m.index, ...made }
  }
  return best ? { value: best.value, hasTime: best.hasTime } : null
}

const istDay = (ms: number) => Math.floor((ms + IST_OFFSET_MS) / 864e5)

const findLast4 = (text: string): string | undefined => {
  const m =
    /(?:ending(?:\s+(?:with|in))?|card\s+no\.?|a\/c(?:\s+no\.?)?|acct|account(?:\s+no\.?)?|\bac\b)\s*[:\-]?\s*(?:[Xx*•.]+\s*)?(\d{4,6})\b/i.exec(text) ??
    /[Xx*•]{2,}\s?(\d{3,6})\b/.exec(text)
  return m ? m[1]!.slice(-4) : undefined
}

const findChannel = (text: string): Channel => {
  if (/\bUPI\b|\bVPA\b/i.test(text) || VPA_RE.test(text)) return 'upi'
  if (/\bATM\b|cash withdrawal/i.test(text)) return 'atm'
  if (/credit card|debit card|\bcard\b/i.test(text)) return 'card'
  if (/\bIMPS\b/i.test(text)) return 'imps'
  if (/\bNEFT\b|\bRTGS\b/i.test(text)) return 'neft'
  if (/net ?banking|internet banking/i.test(text)) return 'netbanking'
  if (/wallet/i.test(text)) return 'wallet'
  return 'other'
}

export const parseTransactionEmail = (email: EmailInput): ParsedTxn | null => {
  const textPart = email.text?.trim() ?? ''
  const noisy = !textPart || /@media|\{[^}]*:[^}]*\}|<\/?[a-z]+/i.test(textPart)
  const body = noisy && email.html ? htmlToText(email.html) : textPart
  const text = normalize(body.replace(/\uFFFD/g, ' ')).slice(0, 4000)
  const haystack = `${email.subject}\n${text}`
  if (!text) return null
  const head = `${email.subject}\n${text.slice(0, 450)}`
  if (NOT_A_TXN.test(head) && !/\b(has been|is|was) (debited|credited)\b|\bspent\b|transaction amount/i.test(head)) return null
  if (/\bOTP\b|declined|\bfailed\b|unsuccessful/i.test(head)) return null

  const amount = findAmount(text) ?? findAmount(email.subject)
  if (!amount) return null

  const debit = DEBIT_RE.exec(text) ?? (DEBIT_RE.test(email.subject) ? ({ index: text.length, 0: '' } as unknown as RegExpExecArray) : null)
  const credit = CREDIT_RE.exec(text)
  let direction: 'debit' | 'credit'
  if (debit && credit) {
    const reversal = /refund|revers/i.test(credit[0])
    direction = reversal || credit.index < debit.index ? 'credit' : 'debit'
    // "Acct debited ...; RAHUL credited" → debit
    if (/;\s*[A-Za-z .]+credited/i.test(text) && debit.index < credit.index) direction = 'debit'
  } else if (debit) direction = 'debit'
  else if (credit) direction = 'credit'
  else return null

  const bank = detectBank(email.from, haystack)
  const channel = findChannel(text)
  const last4 = findLast4(text)
  const isCard = /credit card|debit card|\bcard\b/i.test(text)

  let merchant = ''
  let vpa: string | undefined
  for (const p of MERCHANT_PATTERNS) {
    const m = p.re.exec(text)
    if (!m || !m[p.group]) continue
    const candidate = cleanMerchant(m[p.group]!)
    if (candidate.length < 2 || /^(rs|inr|your|the|a\/c|account)$/i.test(candidate)) continue
    if (/^(?:rs\.?|inr|₹)\s*\d/i.test(candidate)) continue
    if (/@[a-z0-9-]+\.[a-z]/i.test(candidate)) continue // an email address, not a merchant
    if (/^(inform|you\b|your\b|we\b|dear\b|the account|this\b|our\b|view in|click|sbm bank|hdfc bank|axis bank)/i.test(candidate)) continue
    merchant = /^\d{3,6}$/.test(candidate) ? `A/c ••${candidate.slice(-4)}` : candidate
    if (p.vpaGroup) vpa = m[p.vpaGroup]
    break
  }
  if (!vpa) vpa = VPA_RE.exec(text)?.[1]
  if (!merchant) merchant = vpa ? cleanMerchant(vpa) : 'Unknown'
  if (/Int\.?\s*Pd\b|interest (paid|credited)/i.test(text)) merchant = 'Interest'
  merchant = prettyName(merchant).slice(0, 60)

  const p2p =
    channel === 'upi' || channel === 'imps' || channel === 'neft'
      ? isPersonName(merchant, vpa) || /\bP2P\b|\bP2A\b/.test(text) || merchant.startsWith('A/c ••')
      : false

  if (direction === 'credit' && isCard && !/refund|revers|cashback/i.test(text) && (merchant === 'Unknown' || /bank|card/i.test(merchant))) merchant = 'Card payment received'

  // A date without a time ("on 11-12-26") is the day the email arrived: its arrival time is the
  // closest thing to when it happened, better than an invented noon.
  const found = findDateDetail(text)
  const occurredAt =
    found === null || Math.abs(found.value - email.date) >= 45 * 864e5 || (!found.hasTime && istDay(found.value) === istDay(email.date)) ? email.date : found.value

  const reference = /(?:ref(?:erence)?(?:\s*(?:no|number|#))?\.?|UPI:|RRN)\s*(?:is\s*)?[:\-]?\s*(\d{6,})/i.exec(text)?.[1]

  const bankShort = bank?.short ?? 'Bank'
  const kind = isCard ? 'card' : last4 || channel !== 'other' ? 'account' : 'unknown'
  const label = `${bankShort} ${kind === 'card' ? 'Card' : kind === 'account' ? 'A/c' : ''}${last4 ? ` ••${last4}` : ''}`.replace(/\s+/g, ' ').trim()

  return {
    amount: amount.amount,
    currency: amount.currency,
    direction,
    merchant,
    merchantKey: merchantKey(merchant),
    vpa,
    isPersonToPerson: p2p,
    account: { bank: bank?.name ?? 'Unknown', kind, last4, label },
    channel,
    occurredAt,
    reference,
    // money into a card is a bill payment, not income
    category: direction === 'credit' && isCard && !/refund|revers|cashback/i.test(text) ? 'card_payment' : categorize(merchant, { isPersonToPerson: p2p, direction }),
    parser: `rules:${bankShort.toLowerCase()}`,
  }
}

/** Cheap pre-filter: does this email look like it might be a transaction alert? */
export const looksLikeTransaction = (subject: string, text: string) => {
  const s = `${subject}\n${text}`.slice(0, 4000)
  if (/\bOTP\b|one[- ]time password/i.test(s)) return false
  return new RegExp(CURRENCY_TOKEN, 'i').test(s) && (DEBIT_RE.test(s) || CREDIT_RE.test(s))
}
