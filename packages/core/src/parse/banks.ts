/** Known Indian bank / card issuer senders. Matched against the sender address (case-insensitive). */
export const BANKS: { name: string; short: string; domains: string[]; text?: RegExp }[] = [
  { name: 'HDFC Bank', short: 'HDFC', domains: ['hdfcbank.net', 'hdfcbank.com', 'hdfcbank.bank.in', 'hdfc.bank.in'], text: /HDFC Bank/i },
  { name: 'Axis Bank', short: 'Axis', domains: ['axisbank.com', 'axis.bank.in', 'axisbank.bank.in'], text: /Axis Bank/i },
  { name: 'ICICI Bank', short: 'ICICI', domains: ['icicibank.com', 'icici.bank.in', 'icicibank.bank.in'], text: /ICICI Bank/i },
  { name: 'SBI Card', short: 'SBI Card', domains: ['sbicard.com'], text: /SBI (Credit )?Card/i },
  { name: 'SBI', short: 'SBI', domains: ['sbi.co.in', 'sbi.bank.in', 'onlinesbi.sbi', 'alerts.sbi.co.in'], text: /\bSBI\b|State Bank/i },
  { name: 'Kotak', short: 'Kotak', domains: ['kotak.com', 'kotak.bank.in', 'kotakbank.com'], text: /Kotak/i },
  { name: 'IDFC FIRST', short: 'IDFC', domains: ['idfcfirstbank.com', 'idfcfirst.bank.in', 'idfcbank.com'], text: /IDFC FIRST/i },
  { name: 'YES Bank', short: 'YES', domains: ['yesbank.in', 'yes.bank.in'], text: /YES Bank/i },
  { name: 'IndusInd', short: 'IndusInd', domains: ['indusind.com', 'indusind.bank.in'], text: /IndusInd/i },
  { name: 'RBL Bank', short: 'RBL', domains: ['rblbank.com', 'rbl.bank.in'], text: /RBL Bank/i },
  { name: 'Federal Bank', short: 'Federal', domains: ['federalbank.co.in', 'federal.bank.in', 'fi.money'], text: /Federal Bank/i },
  { name: 'AU Bank', short: 'AU', domains: ['aubank.in', 'au.bank.in'], text: /AU (Small Finance )?Bank/i },
  { name: 'HSBC', short: 'HSBC', domains: ['hsbc.co.in', 'hsbc.com'], text: /HSBC/i },
  { name: 'Standard Chartered', short: 'SC', domains: ['sc.com', 'standardchartered.com'], text: /Standard Chartered/i },
  { name: 'American Express', short: 'Amex', domains: ['americanexpress.com', 'aexp.com', 'welcome.aexp.com'], text: /American Express|Amex/i },
  { name: 'OneCard', short: 'OneCard', domains: ['getonecard.app', 'onecard.app'], text: /OneCard/i },
  { name: 'Niyo', short: 'Niyo', domains: ['goniyo.com', 'niyo.co', 'sbmbank.co.in', 'sbm.bank.in'], text: /Niyo|SBM Bank/i },
  { name: 'Jupiter', short: 'Jupiter', domains: ['jupiter.money'], text: /Jupiter/i },
  { name: 'slice', short: 'slice', domains: ['sliceit.com', 'slice.bank.in'], text: /\bslice\b/i },
  { name: 'Bank of Baroda', short: 'BoB', domains: ['bankofbaroda.com', 'bobfinancial.com', 'bankofbaroda.bank.in'], text: /Bank of Baroda/i },
  { name: 'DBS', short: 'DBS', domains: ['dbs.com'], text: /DBS Bank/i },
  { name: 'Paytm', short: 'Paytm', domains: ['paytm.com', 'paytmbank.com'], text: /Paytm/i },
]

/** Domain of an address like "HDFC Bank <alerts@hdfcbank.net>" or "alerts@hdfcbank.net". */
export const senderDomain = (from: string) => {
  const addr = /<([^>]+)>/.exec(from)?.[1] ?? from
  const at = addr.lastIndexOf('@')
  return at < 0 ? '' : addr.slice(at + 1).trim().toLowerCase()
}

export const detectBank = (from: string, text: string) => {
  const domain = senderDomain(from)
  for (const b of BANKS) if (domain && b.domains.some((d) => domain === d || domain.endsWith(`.${d}`))) return b
  for (const b of BANKS) if (b.text?.test(text)) return b
  return null
}

/** Exact domain or a subdomain of a known bank domain (never a substring match). */
export const isBankSender = (from: string) => {
  const domain = senderDomain(from)
  if (!domain) return false
  return BANKS.some((b) => b.domains.some((d) => domain === d || domain.endsWith(`.${d}`)))
}

/** Gmail search fragment matching all known bank senders. */
export const gmailBankQuery = () => `from:(${BANKS.flatMap((b) => b.domains).join(' OR ')})`
