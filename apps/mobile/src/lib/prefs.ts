import Storage from 'expo-sqlite/kv-store'
import { create } from 'zustand'

/** Device-local preferences persisted in a tiny SQLite key-value store. */
export type Prefs = {
  /** Ground colour. The app is dark-only by design. */
  theme: 'dark' | 'black'
  hideAmounts: boolean
  appLock: boolean
  notificationsAsked: boolean
}

const DEFAULTS: Prefs = { theme: 'dark', hideAmounts: false, appLock: false, notificationsAsked: false }
const KEY = 'splitter.prefs'

const load = (): Prefs => {
  try {
    const raw = Storage.getItemSync(KEY)
    if (!raw) return DEFAULTS
    const p = { ...DEFAULTS, ...JSON.parse(raw) } as Omit<Prefs, 'theme'> & { theme: string }
    return { ...p, theme: p.theme === 'oled' || p.theme === 'black' ? 'black' : 'dark' }
  } catch {
    return DEFAULTS
  }
}

export const usePrefs = create<Prefs & { set: (p: Partial<Prefs>) => void }>((set, get) => ({
  ...load(),
  set: (p) => {
    set(p)
    const { set: _s, ...rest } = { ...get(), ...p }
    Storage.setItemSync(KEY, JSON.stringify(rest))
  },
}))

export const kv = {
  get: <T>(key: string, fallback: T): T => {
    try {
      const raw = Storage.getItemSync(key)
      return raw ? (JSON.parse(raw) as T) : fallback
    } catch {
      return fallback
    }
  },
  set: (key: string, value: unknown) => Storage.setItemSync(key, JSON.stringify(value)),
  remove: (key: string) => Storage.removeItemSync(key),
}
