import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'

import { pullInbox } from '../../lib/actions.ts'
import { api, type MailStatus } from '../../lib/api.ts'
import { connectGmail as connectGmailFlow } from '../../lib/auth.ts'
import { relative } from '../../lib/dates.ts'
import { useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { ForwardReset, ForwardSetup } from '../../features/forwardSetup.tsx'
import { Badge, Button, Card, SectionHeader, Text, Tile } from '../../ui/primitives.tsx'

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

  // Waiting for Gmail's confirmation mail, then for the first forwarded bank email: check every
  // few seconds so the steps tick themselves off.
  const f = status?.forwarding
  const waiting = Boolean(f && (!f.confirmation || (f.seenAt ?? 0) <= (f.resetAt ?? 0)))
  useEffect(() => {
    if (!waiting) return
    const started = Date.now()
    const id = setInterval(() => (Date.now() - started > 15 * 60e3 ? clearInterval(id) : load()), f?.confirmation ? 15000 : 6000)
    return () => clearInterval(id)
  }, [waiting, Boolean(f?.confirmation), load])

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
          <SectionHeader title="Forward from Gmail" />
          <ForwardSetup status={status} email={status.email} />

          <SectionHeader title="Outlook, Yahoo and others" />
          <Card>
            <Text variant="body" tone="secondary">
              Add a rule that forwards mail from your bank’s alert address to your Splitter address. Any mail provider works.
            </Text>
          </Card>

          {status.gmail || status.gmailConnect ? gmailSection : null}

          <SectionHeader title="Stop or start over" />
          <ForwardReset email={status.email} onChanged={load} />
        </>
      ) : null}
    </Screen>
  )
}
