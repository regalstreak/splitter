import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'

import { pullInbox } from '../../lib/actions.ts'
import { api, type MailStatus } from '../../lib/api.ts'
import { API_URL, APP_SCHEME } from '../../lib/config.ts'
import { relative } from '../../lib/dates.ts'
import { useSession } from '../../lib/session.ts'
import { radius, useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { Badge, Button, Card, SectionHeader, Tap, Text } from '../../ui/primitives.tsx'

const STEPS = [
  'Gmail → Settings → Forwarding and POP/IMAP → Add a forwarding address',
  'Paste your Splitter address below. The confirmation code shows up here.',
  'Create a filter: From your banks’ alert addresses → Forward to your Splitter address.',
]

export default function Mail() {
  const t = useTheme()
  const token = useSession((s) => s.session?.token)
  const [status, setStatus] = useState<MailStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)

  const load = useCallback(() => {
    api
      .mail()
      .then((s) => {
        setStatus(s)
        setError(null)
      })
      .catch((e) => setError((e as Error).message))
  }, [])
  useEffect(load, [load])

  const connectGmail = async () => {
    const redirect = `${APP_SCHEME}://mail`
    const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/auth/google/start?mode=gmail&token=${encodeURIComponent(token ?? '')}&redirect=${encodeURIComponent(redirect)}`, redirect)
    if (result.type === 'success') {
      const url = new URL(result.url)
      if (url.searchParams.get('error')) toast(`Gmail: ${url.searchParams.get('error')}`, 'alert-circle')
      else {
        toast(`Connected ${url.searchParams.get('email') ?? 'Gmail'} · importing last 30 days`)
        setTimeout(() => pullInbox().catch(() => {}), 4000)
      }
    }
    load()
  }

  const syncNow = async () => {
    setSyncing(true)
    try {
      const r = await api.mailSync()
      const n = await pullInbox()
      toast(`Checked mail · ${r.imported} new, ${n} imported`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setSyncing(false)
      load()
    }
  }

  return (
    <Screen header={<Header title="Mail & bank alerts" />}>
      <Text variant="label" tone="secondary" style={{ lineHeight: 21 }}>
        Splitter only reads bank & card alert emails, keeps the parsed amount/merchant/date, and never stores the email itself.
      </Text>

      {!status && !error ? <ActivityIndicator style={{ marginTop: 30 }} color={t.accent} /> : null}
      {error ? (
        <Card style={{ marginTop: 20 }}>
          <Text tone="negative">{error}</Text>
        </Card>
      ) : null}

      {status ? (
        <>
          <SectionHeader title="Gmail" />
          <Card style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="logo-google" size={22} color={t.text} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{status.gmail?.email ?? 'Connect Gmail'}</Text>
                <Text variant="caption" tone="tertiary">
                  {status.gmail
                    ? status.gmail.status === 'active'
                      ? `${status.gmail.push ? 'Real-time' : 'Checked every 10 min'} · last ${status.gmail.lastSyncAt ? relative(status.gmail.lastSyncAt) : 'never'}`
                      : (status.gmail.lastError ?? status.gmail.status)
                    : 'Read-only access, alerts only'}
                </Text>
              </View>
              {status.gmail ? <Badge label={status.gmail.status === 'active' ? 'On' : 'Fix'} tone={status.gmail.status === 'active' ? 'positive' : 'negative'} /> : null}
            </View>
            {status.gmail ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button title="Check now" icon="refresh" size="md" variant="secondary" style={{ flex: 1 }} loading={syncing} onPress={syncNow} />
                <Button
                  title="Disconnect"
                  size="md"
                  variant="danger"
                  style={{ flex: 1 }}
                  onPress={() =>
                    Alert.alert('Disconnect Gmail?', 'Already imported transactions stay.', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Disconnect', style: 'destructive', onPress: () => api.disconnectGmail().then(load) },
                    ])
                  }
                />
              </View>
            ) : status.googleConfigured ? (
              <Button title="Connect Gmail" icon="logo-google" size="md" onPress={connectGmail} />
            ) : (
              <Text variant="caption" tone="tertiary">
                Gmail connect isn't configured on this server yet (needs a Google OAuth client). Use forwarding below — it works with any mail provider.
              </Text>
            )}
          </Card>

          <SectionHeader title="Forward alerts (any provider)" />
          <Card style={{ gap: 14 }}>
            <Tap
              onPress={async () => {
                await Clipboard.setStringAsync(status.forwarding.address)
                toast('Address copied')
              }}
              accessibilityLabel="Copy forwarding address"
              style={{ padding: 14, borderRadius: radius.md, backgroundColor: t.surface2, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Ionicons name="at" size={18} color={t.textSecondary} />
              <Text variant="label" style={{ flex: 1, fontVariant: ['tabular-nums'] }} selectable>
                {status.forwarding.address}
              </Text>
              <Ionicons name="copy-outline" size={18} color={t.textSecondary} />
            </Tap>
            {status.forwarding.confirmation ? (
              <View style={{ padding: 12, borderRadius: radius.md, backgroundColor: t.accentSoft, gap: 4 }}>
                <Text variant="caption" tone="accent">
                  Gmail confirmation code received
                </Text>
                <Text variant="heading" selectable>
                  {status.forwarding.confirmation.code}
                </Text>
              </View>
            ) : null}
            {STEPS.map((s, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
                <Text variant="label" tone="accent" style={{ width: 18 }}>
                  {i + 1}.
                </Text>
                <Text variant="label" tone="secondary" style={{ flex: 1, lineHeight: 20 }}>
                  {s}
                </Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  )
}
