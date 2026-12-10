import { secureStorage } from './platform/secure'
import { create } from 'zustand'

export type Session = { token: string; userId: string; name: string }

const KEY = 'splitter.session.v1'

type SessionState = {
  session: Session | null
  ready: boolean
  load: () => Promise<void>
  signIn: (s: Session) => Promise<void>
  signOut: () => Promise<void>
}

export const useSession = create<SessionState>((set) => ({
  session: null,
  ready: false,
  load: async () => {
    try {
      const raw = await secureStorage.get(KEY)
      set({ session: raw ? (JSON.parse(raw) as Session) : null, ready: true })
    } catch {
      set({ session: null, ready: true })
    }
  },
  signIn: async (s) => {
    await secureStorage.set(KEY, JSON.stringify(s))
    set({ session: s })
  },
  signOut: async () => {
    await secureStorage.remove(KEY)
    set({ session: null })
  },
}))

/** Non-null session for screens behind the auth gate. */
export const useMe = () => {
  const s = useSession((x) => x.session)
  if (!s) throw new Error('No session')
  return s
}
