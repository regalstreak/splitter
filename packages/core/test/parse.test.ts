import { describe, expect, it } from 'vitest'

import { parseTransactionEmail, type ParsedTxn } from '../src/index.ts'

const DATE = Date.UTC(2026, 11, 6, 6, 0, 0) // 6 Dec 2026 11:30 IST

type Case = {
  name: string
  from: string
  subject: string
  text: string
  expect: Partial<Omit<ParsedTxn, 'account'>> & { last4?: string; bank?: string } | null
}

const CASES: Case[] = [
  {
    name: 'HDFC credit card (classic)',
    from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>',
    subject: 'Alert : Update on your HDFC Bank Credit Card',
    text: 'Dear Card Member, Thank you for using your HDFC Bank Credit Card ending 4521 for Rs 1,840.00 at SWIGGY on 05-12-2026 21:14:03. Authorization code:- 123456. After the above transaction, the available balance on your card is Rs 1,23,000.00.',
    expect: { amount: 184000, direction: 'debit', merchant: 'Swiggy', last4: '4521', bank: 'HDFC Bank', channel: 'card', category: 'food_delivery' },
  },
  {
    name: 'HDFC credit card (2025 format)',
    from: 'alerts@hdfcbank.bank.in',
    subject: 'Rs.1840.00 debited via Credit Card **4521',
    text: 'Dear Customer, Rs.1840.00 is debited from your HDFC Bank Credit Card ending 4521 towards BUNDL TECHNOLOGIES PVT LTD on 05 Dec, 2026 at 21:14:03. If you did not authorize this transaction, please report it immediately by calling on 18002586161.',
    expect: { amount: 184000, direction: 'debit', merchant: 'Bundl Technologies', last4: '4521', category: 'food_delivery' },
  },
  {
    name: 'HDFC UPI debit to a person',
    from: 'alerts@hdfcbank.net',
    subject: '❗ You have done a UPI txn. Check details!',
    text: 'Dear Customer, Rs.500.00 has been debited from account **7788 to VPA rahul.sharma@okaxis RAHUL SHARMA on 05-12-26. Your UPI transaction reference number is 634512345678. If you did not authorize this transaction, please report it immediately.',
    expect: { amount: 50000, direction: 'debit', merchant: 'Rahul Sharma', vpa: 'rahul.sharma@okaxis', isPersonToPerson: true, channel: 'upi', category: 'transfers', reference: '634512345678', last4: '7788' },
  },
  {
    name: 'HDFC UPI credit',
    from: 'alerts@hdfcbank.net',
    subject: '💰 You have received money!',
    text: 'Dear Customer, Rs. 460.00 is successfully credited to your account **7788 by VPA priya@ybl PRIYA MEHTA on 06-12-26. Your UPI transaction reference number is 634598765432. Thank you for banking with us.',
    expect: { amount: 46000, direction: 'credit', merchant: 'Priya Mehta', vpa: 'priya@ybl', isPersonToPerson: true, category: 'transfers' },
  },
  {
    name: 'Axis credit card',
    from: 'Axis Bank Alerts <alerts@axisbank.com>',
    subject: 'Transaction alert on Axis Bank Credit Card no. XX9012',
    text: 'Thank you for using your Axis Bank Credit Card XX9012 for INR 2,340.00 at ZOMATO on 04-12-2026 20:11:45 IST. Available limit: INR 1,23,456.00. If this transaction was not initiated by you, please call 18604195555.',
    expect: { amount: 234000, direction: 'debit', merchant: 'Zomato', last4: '9012', bank: 'Axis Bank', category: 'food_delivery' },
  },
  {
    name: 'Axis credit card (table format)',
    from: 'alerts@axis.bank.in',
    subject: 'INR 899 spent using Axis Bank Card XX9012',
    text: 'Transaction Amount: INR 899\nMerchant Name: AMAZON PAY INDIA\nAxis Bank Credit Card No. XX9012\nDate & Time: 03-12-2026, 15:42:10 IST\nAvailable Limit*: INR 2,00,000',
    expect: { amount: 89900, direction: 'debit', merchant: 'Amazon Pay India', last4: '9012', category: 'shopping' },
  },
  {
    name: 'Axis account UPI to merchant',
    from: 'alerts@axisbank.com',
    subject: 'Debit transaction alert for Axis Bank A/c',
    text: 'INR 350.00 was debited from your A/c no. XX3456.\nAmount Debited: INR 350.00\nAccount Number: XX3456\nDate & Time: 02-12-26, 09:15:22 IST\nTransaction Info: UPI/P2M/634511112222/BLINKIT\nIf this transaction was not initiated by you, call 18001035577.',
    expect: { amount: 35000, direction: 'debit', merchant: 'Blinkit', last4: '3456', channel: 'upi', category: 'groceries' },
  },
  {
    name: 'ICICI credit card',
    from: 'credit_cards@icicibank.com',
    subject: 'Transaction alert for your ICICI Bank Credit Card',
    text: 'Dear Customer, Your ICICI Bank Credit Card XX0007 has been used for a transaction of INR 1,299.00 on Dec 01, 2026 at 19:30:11. Info: UBER INDIA SYSTEMS PVT. The Available Credit Limit on your card is INR 1,50,000.00.',
    expect: { amount: 129900, direction: 'debit', merchant: 'Uber India Systems PVT', last4: '0007', category: 'transport' },
  },
  {
    name: 'ICICI account UPI',
    from: 'alerts@icicibank.com',
    subject: 'Transaction alert',
    text: 'Dear Customer, ICICI Bank Acct XX123 debited for Rs 2,000.00 on 30-Nov-26; Arjun Kumar credited. UPI:634500001111. Call 18002662 for dispute.',
    expect: { amount: 200000, direction: 'debit', merchant: 'Arjun Kumar', isPersonToPerson: true, reference: '634500001111' },
  },
  {
    name: 'SBI Card',
    from: 'onlinesbicard@sbicard.com',
    subject: 'Transaction Alert from SBI Card',
    text: 'Rs.649.00 spent on your SBI Credit Card ending 3344 at NETFLIX ENTERTAINMENT SERVICES on 29/11/26. Trxn. not done by you? Report at https://sbicard.com/Dispute',
    expect: { amount: 64900, direction: 'debit', merchant: 'Netflix Entertainment Services', last4: '3344', bank: 'SBI Card', category: 'subscriptions' },
  },
  {
    name: 'Kotak UPI to merchant VPA',
    from: 'BankAlerts@kotak.com',
    subject: 'Kotak Bank Transaction Alert',
    text: 'Sent Rs.250.00 from Kotak Bank AC X5566 to swiggy@ybl on 28-11-26.UPI Ref 634599990000. Not you, https://kotak.com/KBANKT/Fraud',
    expect: { amount: 25000, direction: 'debit', merchant: 'Swiggy', vpa: 'swiggy@ybl', last4: '5566', category: 'food_delivery' },
  },
  {
    name: 'IDFC FIRST account',
    from: 'transaction.alerts@idfcfirstbank.com',
    subject: 'Debit Alert',
    text: 'Your A/C XXXXXXX8899 has been debited with INR 1,250.00 on 25/11/2026 13:05 towards UPI/634512340000/DMART AVENUE. Available balance: INR 45,000.00',
    expect: { amount: 125000, direction: 'debit', merchant: 'Dmart Avenue', last4: '8899', category: 'groceries' },
  },
  {
    name: 'SBI account UPI without currency',
    from: 'donotreply.sbiatm@alerts.sbi.co.in',
    subject: 'Transaction Alert',
    text: 'Dear UPI user A/C X6789 debited by 750.0 on date 24Nov26 trf to KIRAN K Refno 634511223344. If not u? call 1800111109.',
    expect: { amount: 75000, direction: 'debit', merchant: 'Kiran K', last4: '6789' },
  },
  {
    name: 'Foreign currency card spend',
    from: 'alerts@hdfcbank.net',
    subject: 'Alert : Update on your HDFC Bank Credit Card',
    text: 'Thank you for using your HDFC Bank Credit Card ending 4521 for USD 45.20 at UBER *TRIP on 20-11-2026 08:01:12. Authorization code:- 654321.',
    expect: { amount: 4520, currency: 'USD', direction: 'debit', merchant: 'Uber Trip', category: 'transport' },
  },
  {
    name: 'Refund is a credit',
    from: 'alerts@hdfcbank.net',
    subject: 'Refund processed',
    text: 'Dear Customer, a refund of Rs 899.00 from AMAZON has been credited to your HDFC Bank Credit Card ending 4521 on 05-12-2026.',
    expect: { amount: 89900, direction: 'credit' },
  },
  {
    name: 'HDFC credit card (2026 format, gateway prefix)',
    from: 'HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>',
    subject: 'Rs.245.00 debited via Credit Card **9921',
    text: 'Dear Customer, Greetings from HDFC Bank! Rs.245.00 is debited from your HDFC Bank Credit Card ending 9921 towards PYU*Swiggy Food on 12 Nov, 2026 at 01:34:21. To know your available balance, outstanding amount and transactions in detail, please visit MyCards: https://mycards.hdfc.bank.in If you did not authorize this transaction, please report it immediately.',
    expect: { amount: 24500, direction: 'debit', merchant: 'Swiggy Food', last4: '9921', category: 'food_delivery', channel: 'card' },
  },
  {
    name: 'HDFC UPI (2026 format, name in parentheses)',
    from: 'alerts@hdfcbank.bank.in',
    subject: '❗ You have done a UPI txn. Check details!',
    text: "Dear Customer, Greetings from HDFC Bank! Rs.45.00 is debited from your account ending 2155 towards VPA ******1234@ybl (MATHAJI STORE 2) on 17-11-26. UPI transaction reference no.: 634512340000. If you did not authorize this transaction, please report it immediately at: a. When in India (Toll free): 1800 202 6161 c. Or SMS 'BLOCK UPI' to 7308080808.",
    expect: { amount: 4500, direction: 'debit', merchant: 'Mathaji Store 2', channel: 'upi', last4: '2155', reference: '634512340000' },
  },
  {
    name: 'HDFC UPI to a person (2026 format)',
    from: 'alerts@hdfcbank.bank.in',
    subject: '❗ You have done a UPI txn. Check details!',
    text: 'Dear Customer, Greetings from HDFC Bank! Rs.500.00 is debited from your account ending 2155 towards VPA rahul.s@okaxis (RAHUL SHARMA) on 17-11-26. UPI transaction reference no.: 634512340001.',
    expect: { amount: 50000, merchant: 'Rahul Sharma', isPersonToPerson: true, category: 'transfers' },
  },
  {
    name: 'HDFC IMPS account transfer (HTML-only 2026)',
    from: 'alerts@hdfcbank.bank.in',
    subject: 'View: Account update for your HDFC Bank A/c',
    text: 'Dear Customer, Greetings from HDFC Bank! INR 37,500.00 has been debited from your account ending xxxxxxxxxx2155 on 01-11-26 and credited to the account ending xxxxxxxxxx9884 via IMPS. IMPS Reference No: 630512345678 Available Balance: INR 2,14,071.12 Did you know? You can pay your utility bills automatically using BillPay, apply now for offers.',
    expect: { amount: 3750000, direction: 'debit', merchant: 'A/c ••9884', isPersonToPerson: true, category: 'transfers', last4: '2155' },
  },
  {
    name: 'Axis alert with a promo footer is still a transaction',
    from: 'alerts@axis.bank.in',
    subject: 'INR 322 spent on credit card no. XX7507',
    text: "Dear Neil, Here's the summary of your Axis Bank Credit Card Transaction: Transaction Amount: INR 322 Merchant Name: SWIGGY Axis Bank Credit Card No. XX7507 Date & Time: 14-11-2026, 20:11:45 IST Available Limit*: INR 1,40,000.00. Exclusive offer: apply now for a personal loan, you are eligible!",
    expect: { amount: 32200, merchant: 'Swiggy', category: 'food_delivery' },
  },
  {
    name: 'OTP is ignored',
    from: 'alerts@hdfcbank.net',
    subject: 'OTP for transaction',
    text: '345678 is your OTP for transaction of Rs 1,999.00 at AMAZON on HDFC Bank Card ending 4521. Valid for 5 mins. Do not share.',
    expect: null,
  },
  {
    name: 'Statement is ignored',
    from: 'emailstatements.cards@hdfcbank.net',
    subject: 'Your HDFC Bank Credit Card statement for November 2026',
    text: 'Your HDFC Bank Credit Card statement for November 2026 is ready. Total amount due: Rs 12,345.00. Minimum amount due Rs 620.00. Payment due date 25-12-2026.',
    expect: null,
  },
  {
    name: 'Declined is ignored',
    from: 'alerts@hdfcbank.net',
    subject: 'Transaction declined',
    text: 'Your transaction of Rs 5,000.00 at XYZ STORE on HDFC Bank Credit Card ending 4521 was declined due to insufficient limit.',
    expect: null,
  },
]

describe('parseTransactionEmail', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const r = parseTransactionEmail({ from: c.from, subject: c.subject, text: c.text, date: DATE })
      if (c.expect === null) {
        expect(r).toBeNull()
        return
      }
      expect(r).not.toBeNull()
      const { last4, bank, ...rest } = c.expect
      expect(r).toMatchObject(rest)
      if (last4) expect(r!.account.last4).toBe(last4)
      if (bank) expect(r!.account.bank).toBe(bank)
    })
  }

  it('extracts the transaction time in IST', () => {
    const r = parseTransactionEmail({ from: 'alerts@hdfcbank.net', subject: '', text: CASES[0]!.text, date: DATE })
    expect(new Date(r!.occurredAt).toISOString()).toBe('2026-12-05T15:44:03.000Z')
  })

  it('prefers the HTML part when the text part is CSS soup (Axis 2026)', () => {
    const r = parseTransactionEmail({
      from: 'alerts@axis.bank.in',
      subject: 'INR 134 spent on credit card no. XX7507',
      text: "Untitled 29-10-2026 Dear Neil, Here's the summary of your Axis Bank Credit Card Transaction: @media screen and (min-width: 600px) { .flex-container { display: flex !important; } }",
      html: '<html><head><style>@media screen { .x { display: flex } }</style></head><body><p>Dear Neil, Here\'s the summary of your Axis Bank Credit Card Transaction:</p><table><tr><td>Transaction Amount:</td><td>INR\uFFFD134.00</td></tr><tr><td>Merchant Name:</td><td>SWISH</td></tr><tr><td>Axis Bank Credit Card No.</td><td>XX7507</td></tr><tr><td>Date &amp; Time:</td><td>29-11-2026, 17:00:02 IST</td></tr></table></body></html>',
      date: DATE,
    })
    expect(r).toMatchObject({ amount: 13400, merchant: 'Swish', category: 'groceries', direction: 'debit' })
  })

  it('parses HTML-only emails', () => {
    const r = parseTransactionEmail({
      from: 'alerts@axisbank.com',
      subject: 'Alert',
      html: '<html><body><table><tr><td>Transaction Amount:</td><td>INR&nbsp;450.00</td></tr><tr><td>Merchant Name:</td><td>STARBUCKS COFFEE</td></tr><tr><td>Axis Bank Credit Card No.</td><td>XX9012</td></tr></table><p>spent on your card</p></body></html>',
      date: DATE,
    })
    expect(r).toMatchObject({ amount: 45000, merchant: 'Starbucks Coffee', category: 'eating_out' })
  })
})

describe('date without a time', () => {
  const text = 'Dear Customer, Rs.1.00 has been debited from account 2155 to VPA ******2150@ptyes on 11-12-26. Your UPI transaction reference number is 534512345678.'
  const from = 'HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>'
  it('uses the arrival time when the alert names the same day', () => {
    const arrived = Date.UTC(2026, 11, 11, 11, 20, 0) // 16:50 IST
    expect(parseTransactionEmail({ from, subject: 'UPI txn', text, date: arrived })?.occurredAt).toBe(arrived)
  })
  it('keeps the named day (at noon IST) when the email arrives later', () => {
    const arrived = Date.UTC(2026, 11, 13, 4, 0, 0)
    expect(parseTransactionEmail({ from, subject: 'UPI txn', text, date: arrived })?.occurredAt).toBe(Date.UTC(2026, 11, 11, 6, 30, 0))
  })
})
