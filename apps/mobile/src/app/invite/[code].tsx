import { Redirect, useLocalSearchParams } from 'expo-router'

import { setPendingPath } from '../../lib/connect.ts'
import { useSession } from '../../lib/session.ts'

/**
 * Invite links: https://<domain>/j/<code> opens the app here (universal / app links), and the web
 * invite page's "Continue on the web" lands here too. Signed out: sign in first, then join.
 */
export default function Invite() {
  const { code } = useLocalSearchParams<{ code: string }>()
  const signedIn = useSession((s) => Boolean(s.session))
  const target = `/join/${(code ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)}`
  if (signedIn) return <Redirect href={target as never} />
  setPendingPath(target)
  return <Redirect href="/onboarding" />
}
