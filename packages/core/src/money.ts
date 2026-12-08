/**
 * Money is always an integer number of minor units (paise for INR, cents for USD).
 * Never use floats for stored amounts.
 */

export type Currency = string

const SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  SGD: 'S$',
  AED: 'AED ',
  THB: '฿',
  AUD: 'A$',
  CAD: 'C$',
  VND: '₫',
  IDR: 'Rp ',
  MYR: 'RM ',
  LKR: 'Rs ',
  NPR: 'Rs ',
  CHF: 'CHF ',
}

/** Currencies with zero minor digits. */
const ZERO_DECIMAL = new Set(['JPY', 'VND', 'IDR', 'KRW'])

export const SUPPORTED_CURRENCIES = Object.keys(SYMBOLS)

export const minorDigits = (currency: Currency) => (ZERO_DECIMAL.has(currency) ? 0 : 2)

export const currencySymbol = (currency: Currency) => SYMBOLS[currency] ?? `${currency} `

/** Parse a user-typed decimal string ("1,234.5") into minor units. Returns null if invalid. */
export const parseAmount = (input: string, currency: Currency = 'INR'): number | null => {
  const cleaned = input.replace(/[,\s₹$€£¥]/g, '').trim()
  if (cleaned === '' || !/^\d*(\.\d*)?$/.test(cleaned)) return null
  const digits = minorDigits(currency)
  const [whole = '0', frac = ''] = cleaned.split('.')
  const fracPadded = (frac + '000').slice(0, digits)
  const value = Number(whole || '0') * 10 ** digits + (digits > 0 ? Number(fracPadded || '0') : 0)
  return Number.isFinite(value) ? Math.round(value) : null
}

/** Group an integer string with Indian (12,34,567) or western (1,234,567) separators. */
const groupDigits = (int: string, indian: boolean) => {
  if (!indian) return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  if (int.length <= 3) return int
  const last3 = int.slice(-3)
  const rest = int.slice(0, -3)
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}`
}

export type FormatOptions = {
  /** Show minor units even when they're zero. Default: only when non-zero. */
  decimals?: 'auto' | 'always' | 'never'
  /** Prefix with + for positive values. */
  sign?: boolean
  /** Omit the currency symbol. */
  bare?: boolean
  /** Compact large values: ₹1.2L, ₹3.4Cr, $1.2K */
  compact?: boolean
}

export const formatMoney = (minor: number, currency: Currency = 'INR', opts: FormatOptions = {}): string => {
  const digits = minorDigits(currency)
  const negative = minor < 0
  const abs = Math.abs(Math.round(minor))
  const indian = currency === 'INR'
  const symbol = opts.bare ? '' : currencySymbol(currency)
  const sign = negative ? '−' : opts.sign && minor > 0 ? '+' : ''

  if (opts.compact) {
    const major = abs / 10 ** digits
    const compact = compactNumber(major, indian)
    if (compact) return `${sign}${symbol}${compact}`
  }

  const whole = Math.floor(abs / 10 ** digits)
  const frac = digits > 0 ? abs % 10 ** digits : 0
  const decimals = opts.decimals ?? 'auto'
  const showFrac = digits > 0 && (decimals === 'always' || (decimals === 'auto' && frac !== 0))
  const fracStr = showFrac ? `.${String(frac).padStart(digits, '0')}` : ''
  return `${sign}${symbol}${groupDigits(String(whole), indian)}${fracStr}`
}

const compactNumber = (major: number, indian: boolean): string | null => {
  const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/\.?0+$/, '')
  if (indian) {
    if (major >= 1e7) return `${fmt(major / 1e7)}Cr`
    if (major >= 1e5) return `${fmt(major / 1e5)}L`
    if (major >= 1e3) return `${fmt(major / 1e3)}K`
    return null
  }
  if (major >= 1e9) return `${fmt(major / 1e9)}B`
  if (major >= 1e6) return `${fmt(major / 1e6)}M`
  if (major >= 1e3) return `${fmt(major / 1e3)}K`
  return null
}

/** Minor units → plain decimal string without grouping, e.g. for UPI links ("1234.50"). */
export const toDecimalString = (minor: number, currency: Currency = 'INR') => {
  const digits = minorDigits(currency)
  if (digits === 0) return String(minor)
  const abs = Math.abs(minor)
  return `${minor < 0 ? '-' : ''}${Math.floor(abs / 10 ** digits)}.${String(abs % 10 ** digits).padStart(digits, '0')}`
}
