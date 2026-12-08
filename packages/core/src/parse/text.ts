const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: '-',
  mdash: '-',
  bull: '•',
  rupee: '₹',
}

/** Very small HTML → text converter (good enough for bank alert emails, no DOM needed). */
export const htmlToText = (html: string): string =>
  html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      const key = e.toLowerCase()
      if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16))
      if (key.startsWith('#') && key !== '#39') return String.fromCodePoint(parseInt(key.slice(1), 10))
      return ENTITIES[key] ?? m
    })

export const normalize = (text: string) =>
  text
    .replace(/[\u00a0\u2007\u202f\uFFFD]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()

/** Title-case shouty merchant names: "AMAZON PAY INDIA" → "Amazon Pay India". Keeps short acronyms. */
export const prettyName = (s: string) => {
  const cleaned = s.replace(/\s+/g, ' ').trim()
  if (cleaned !== cleaned.toUpperCase() && cleaned !== cleaned.toLowerCase()) return cleaned
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((w) => {
      if (/^(llp|pvt|ltd|ii|iii|iv)$/.test(w)) return w.toUpperCase()
      if (w.length <= 3 && /^(atm|upi|kfc|bmw|ola|pvr|ikea|dmrc|irctc)$/.test(w)) return w.toUpperCase()
      return w.charAt(0).toUpperCase() + w.slice(1)
    })
    .join(' ')
}
