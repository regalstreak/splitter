import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import { gmailBankQuery } from '@splitter/core'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Linking, View } from 'react-native'

import { pullInbox } from '../../lib/actions.ts'
import { api, type MailStatus } from '../../lib/api.ts'
import { connectGmail as connectGmailFlow } from '../../lib/auth.ts'
import { relative } from '../../lib/dates.ts'
import { radius, useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { Badge, Button, Card, SectionHeader, Tap, Text, Tile } from '../../ui/primitives.tsx'

const BANK_SEARCH = gmailBankQuery()

const Step = ({ n, children }: { n: number; children: React.ReactNode }) => (
  <View style={{ flexDirection: 'row', gap: 10 }}>
    <Text variant="body" tone="secondary" style={{ width: 20, fontSize: 18 }}>
      {n}
    </Text>
    <View style={{ flex: 1, gap: 10 }}>{children}</View>
  </View>
)

export default function Mail() {
  const t = useTheme()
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

  // Waiting for Gmail's confirmation mail: check every few seconds so the code appears on its own.
  const waiting = Boolean(status && !status.forwarding.confirmation)
  useEffect(() => {
    if (!waiting) return
    const started = Date.now()
    const id = setInterval(() => (Date.now() - started > 15 * 60e3 ? clearInterval(id) : load()), 6000)
    return () => clearInterval(id)
  }, [waiting, load])

  const copy = async (text: string, what: string) => {
    await Clipboard.setStringAsync(text)
    toast(`${what} copied`)
  }

  const connectGmail = async () => {
    try {
      const email = await connectGmailFlow()
      if (email) {
        toast(`Connected ${email}. Importing the last 30 days.`)
        setTimeout(() => pullInbox().catch(() => {}), 4000)
      }
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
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

  const gmailSection = status ? (
    <>
      <SectionHeader title="Or connect Gmail directly" />
      <Card style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Tile icon="logo-google" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{status.gmail?.email ?? 'Connect Gmail'}</Text>
            <Text variant="caption" tone="secondary">
              {status.gmail
                ? status.gmail.status === 'active'
                  ? `${status.gmail.push ? 'Real-time' : 'Checked every 10 min'} · last ${status.gmail.lastSyncAt ? relative(status.gmail.lastSyncAt) : 'never'}`
                  : (status.gmail.lastError ?? status.gmail.status)
                : 'Read-only access, alerts only'}
            </Text>
          </View>
          {status.gmail ? (
            <Badge label={status.gmail.status === 'active' ? 'On' : 'Fix'} tone={status.gmail.status === 'active' ? 'positive' : 'accent'} />
          ) : null}
        </View>
        {status.gmail ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Check now" size="md" variant="secondary" style={{ flex: 1 }} loading={syncing} onPress={syncNow} />
            <Button
              title="Disconnect"
              size="md"
              variant="danger"
              style={{ flex: 1 }}
              onPress={() =>
                Alert.alert('Disconnect Gmail?', 'Already imported transactions stay.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Disconnect',
                    style: 'destructive',
                    onPress: () => api.disconnectGmail().then(load),
                  },
                ])
              }
            />
          </View>
        ) : (
          <Button title="Connect Gmail" icon="logo-google" size="md" onPress={connectGmail} />
        )}
      </Card>
    </>
  ) : null

  return (
    <Screen header={<Header title="Mail and bank alerts" />}>
      <Text variant="display" tone="accent" style={{ marginTop: 8 }}>
        Let your bank do the typing.
      </Text>
      <Text variant="body" tone="secondary" style={{ marginTop: 10 }}>
        Splitter reads only bank and card alerts. It keeps the amount, merchant and date, and never stores the email.
      </Text>

      {!status && !error ? <ActivityIndicator style={{ marginTop: 30 }} color={t.accent} /> : null}
      {error ? (
        <Card style={{ marginTop: 20 }}>
          <Text tone="accent">{error}</Text>
        </Card>
      ) : null}

      {status ? (
        <>
          <SectionHeader title="Your Splitter address" />
          <Card style={{ gap: 12 }}>
            <Tap
              onPress={() => copy(status.forwarding.address, 'Address')}
              accessibilityLabel="Copy forwarding address"
              style={{
                padding: 14,
                borderRadius: radius.md,
                backgroundColor: t.surface2,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Ionicons name="at" size={18} color={t.textSecondary} />
              <Text variant="label" style={{ flex: 1, fontVariant: ['tabular-nums'] }} selectable>
                {status.forwarding.address}
              </Text>
              <Ionicons name="copy-outline" size={18} color={t.textSecondary} />
            </Tap>
            <Text variant="caption" tone="secondary">
              Forward bank and card alerts here and they show up as transactions within seconds. Only alerts from known banks are read; anything else is
              ignored.
            </Text>
          </Card>

          <SectionHeader title="Set it up in Gmail" />
          <Card style={{ gap: 18 }}>
            <Text variant="caption" tone="secondary">
              Takes about two minutes on a computer (the Gmail app can’t create filters).
            </Text>
            <Step n={1}>
              <Text variant="body">
                In Gmail, open Settings → See all settings → Forwarding and POP/IMAP → Add a forwarding address, and paste your Splitter address.
              </Text>
            </Step>
            <Step n={2}>
              <Text variant="body">Gmail sends a confirmation to Splitter. It appears here by itself.</Text>
              {status.forwarding.confirmation ? (
                <View
                  style={{
                    padding: 12,
                    borderRadius: radius.md,
                    backgroundColor: t.accentSoft,
                    gap: 8,
                  }}
                >
                  <Text variant="caption" tone="accent">
                    Confirmation received {relative(status.forwarding.confirmation.received_at)}
                  </Text>
                  <Text variant="heading" selectable>
                    {status.forwarding.confirmation.code}
                  </Text>
                  {status.forwarding.confirmation.link ? (
                    <Button title="Confirm in Gmail" icon="checkmark-circle" size="md" onPress={() => Linking.openURL(status.forwarding.confirmation!.link!)} />
                  ) : (
                    <Text variant="caption" tone="secondary">
                      Type this code into Gmail’s forwarding settings.
                    </Text>
                  )}
                </View>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={t.textTertiary} />
                  <Text variant="caption" tone="secondary">
                    Waiting for Gmail…
                  </Text>
                </View>
              )}
            </Step>
            <Step n={3}>
              <Text variant="body">
                Copy the bank search, paste it into Gmail’s search bar, then open search options → Create filter → tick “Forward it to” your Splitter address →
                Create filter.
              </Text>
              <Button title="Copy bank search" icon="search" size="md" variant="secondary" onPress={() => copy(BANK_SEARCH, 'Bank search')} />
            </Step>
            <View
              style={{
                padding: 12,
                borderRadius: radius.md,
                backgroundColor: t.surface2,
                flexDirection: 'row',
                gap: 10,
              }}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={t.textSecondary} />
              <Text variant="caption" tone="secondary" style={{ flex: 1 }}>
                Leave Gmail’s forwarding setting on “Disable forwarding”. The filter forwards only bank alerts; Splitter never sees the rest of your inbox.
              </Text>
            </View>
          </Card>

          <SectionHeader title="Outlook, Yahoo and others" />
          <Card>
            <Text variant="body" tone="secondary">
              Add a rule that forwards mail from your bank’s alert address to your Splitter address. Any mail provider works.
            </Text>
          </Card>

          {status.gmail || status.gmailConnect ? gmailSection : null}
        </>
      ) : null}
    </Screen>
  )
}
