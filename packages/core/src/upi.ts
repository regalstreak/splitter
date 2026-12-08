import { toDecimalString } from './money.ts'

export const isValidVpa = (s: string) => /^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,64}$/i.test(s.trim())

/** NPCI UPI deep link. Opens any UPI app (GPay, PhonePe, Paytm, BHIM…) with the payment prefilled. */
export const upiPayUrl = (p: { vpa: string; name: string; amount: number; note?: string; currency?: string }) => {
  const params = [
    ['pa', p.vpa.trim()],
    ['pn', p.name],
    ['am', toDecimalString(p.amount, p.currency ?? 'INR')],
    ['cu', p.currency ?? 'INR'],
    ...(p.note ? [['tn', p.note.slice(0, 50)]] : []),
  ]
  return `upi://pay?${params.map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&')}`
}
