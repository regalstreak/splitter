import { useEffect } from 'react'
import { AppState } from 'react-native'

import { pullInbox } from './actions.ts'

/**
 * Transactions parsed on the server (forwarded or Gmail bank alerts) wait in its inbox until a
 * device pulls them into the user's LiveStore. Pull on start, whenever the app or tab comes back
 * to the foreground, and every 30 s while it's open. Every platform, web included: web gets no
 * push, so this is how a new alert shows up there.
 */
export const useInboxPull = () => {
  useEffect(() => {
    const pull = () => pullInbox().catch(() => {})
    pull()
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') pull()
    })
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') pull()
    }, 30_000)
    return () => {
      appState.remove()
      clearInterval(interval)
    }
  }, [])
}
