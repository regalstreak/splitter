import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Platform, ScrollView, View } from 'react-native'

import { api } from '../lib/api.ts'
import { PENDING_CONNECT } from '../lib/connect.ts'
import { useSession } from '../lib/session.ts'
import { useTheme } from '../theme/index.tsx'
import { Mark } from '../ui/art.tsx'
import { Button, Text, Toggle } from '../ui/primitives.tsx'


const handleFromUrl = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null
  const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('handle')
  if (fromHash) {
    sessionStorage.setItem(PENDING_CONNECT, fromHash)
    // keep the handle out of history and screenshots
    history.replaceState(null, '', window.location.pathname)
    return fromHash
  }
  return sessionStorage.getItem(PENDING_CONNECT)
}

type Info = Awaited<ReturnType<typeof api.consentInfo>>

/**
 * Web only. An AI assistant (Claude, ChatGPT, Cursor, …) asked to connect to this account over MCP;
 * the server's /oauth/authorize sent the browser here. Signed out: sign in first, then come back.
 */
export default function Connect() {
  const t = useTheme()
  const session = useSession((s) => s.session)
  const [handle] = useState(handleFromUrl)
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allowChanges, setAllowChanges] = useState(true)
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null)

  useEffect(() => {
    if (!handle) return setError('This link is incomplete. Start connecting again from your assistant.')
    if (!session) {
      router.replace('/onboarding')
      return
    }
    api
      .consentInfo(handle)
      .then(setInfo)
      .catch((e: Error) => setError(e.message))
  }, [handle, session])

  const answer = async (approve: boolean) => {
    if (!handle) return
    setBusy(approve ? 'allow' : 'deny')
    try {
      const { redirectTo } = await api.consent(handle, approve, allowChanges)
      sessionStorage.removeItem(PENDING_CONNECT)
      window.location.assign(redirectTo)
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
    }
  }

  const can = (icon: keyof typeof Ionicons.glyphMap, title: string, body: string, right?: React.ReactNode) => (
    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', paddingVertical: 12 }}>
      <Ionicons name={icon} size={20} color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="caption" tone="secondary">
          {body}
        </Text>
      </View>
      {right}
    </View>
  )

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 440, gap: 20 }}>
        <Mark size={36} />
        {error ? (
          <>
            <Text variant="title">Can’t connect</Text>
            <Text variant="body" tone="secondary">
              {error}
            </Text>
            <Button title="Go to Splitter" variant="secondary" onPress={() => router.replace('/')} />
          </>
        ) : !info ? (
          <ActivityIndicator color={t.accent} style={{ marginTop: 24 }} />
        ) : (
          <>
            <View style={{ gap: 6 }}>
              <Text variant="title" testID="connect-title">
                Connect {info.clientName} to Splitter?
              </Text>
              <Text variant="body" tone="secondary">
                {info.clientDomain ? `Published by ${info.clientDomain}.` : 'This app named itself, so Splitter can’t verify who made it.'} It will act as you, {session?.name}.
              </Text>
            </View>

            <View style={{ backgroundColor: t.surface, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 4 }}>
              {can('eye-outline', 'See your money', 'Groups, balances, expenses, transactions and spending')}
              {can(
                'create-outline',
                'Make changes for you',
                'Add expenses, split transactions, record payments. Everyone in the group sees them.',
                <Toggle testID="connect-allow-changes" value={allowChanges} onChange={setAllowChanges} />,
              )}
            </View>

            <Text variant="caption" tone="secondary">
              Access goes to <Text variant="caption" style={{ fontWeight: '700' }}>{info.redirectHost}</Text>. You can disconnect it any time from You → AI assistants.
            </Text>
            {info.redirectIsLoopback ? (
              <View style={{ flexDirection: 'row', gap: 10, padding: 14, borderRadius: 12, backgroundColor: t.surface2 }}>
                <Ionicons name="warning-outline" size={18} color={t.text} />
                <Text variant="caption" style={{ flex: 1 }}>
                  This sends access to an app on your computer. Continue only if you just started connecting from it.
                </Text>
              </View>
            ) : null}

            <View style={{ gap: 10 }}>
              <Button testID="connect-allow" title="Allow" loading={busy === 'allow'} disabled={busy !== null} onPress={() => answer(true)} />
              <Button testID="connect-deny" title="Cancel" variant="secondary" loading={busy === 'deny'} disabled={busy !== null} onPress={() => answer(false)} />
            </View>
          </>
        )}
      </View>
    </ScrollView>
  )
}
