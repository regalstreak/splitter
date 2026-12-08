const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const startOfDay = (ms: number) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export const monthKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const monthRange = (key: string) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return { start: new Date(y, m - 1, 1).getTime(), end: new Date(y, m, 1).getTime(), days: new Date(y, m, 0).getDate() }
}

export const shiftMonth = (key: string, delta: number) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  const d = new Date(y, m - 1 + delta, 1)
  return monthKey(d.getTime())
}

export const monthLabel = (key: string, long = true) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  const name = (long ? MONTHS_LONG : MONTHS)[m - 1]
  return y === new Date().getFullYear() ? name! : `${name} ${y}`
}

export const time = (ms: number) => {
  const d = new Date(ms)
  const h = d.getHours()
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

export const shortDate = (ms: number) => {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "Today", "Yesterday", "Mon", "12 Nov", "12 Nov 2025" */
export const dayLabel = (ms: number) => {
  const today = startOfDay(Date.now())
  const day = startOfDay(ms)
  const diff = Math.round((today - day) / 864e5)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff > 1 && diff < 7) return DAYS[new Date(ms).getDay()]!
  const d = new Date(ms)
  return d.getFullYear() === new Date().getFullYear() ? shortDate(ms) : `${shortDate(ms)} ${d.getFullYear()}`
}

export const relative = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return dayLabel(ms)
}
