import { useEffect } from 'react'
import { View } from 'react-native'

import { completeOAuthPopup } from '../../lib/webAuth.ts'
import { useTheme } from '../../theme/index.tsx'
import { Mark } from '../../ui/art.tsx'
import { Text } from '../../ui/primitives.tsx'

/**
 * Web only: the Google popup lands here (same origin) and hands the one-time code back to the tab
 * that opened it. That tab holds the PKCE verifier, so only it can turn the code into a session.
 */
export default function OAuthDone() {
  const t = useTheme()
  useEffect(() => {
    completeOAuthPopup()
    const id = setTimeout(() => window.close(), 400)
    return () => clearTimeout(id)
  }, [])
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: t.bg }}>
      <Mark size={40} />
      <Text variant="body" tone="secondary">
        All done. You can close this window.
      </Text>
    </View>
  )
}
