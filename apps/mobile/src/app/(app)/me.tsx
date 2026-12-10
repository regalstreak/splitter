import { Ionicons } from '@expo/vector-icons'
import { isValidVpa } from '@splitter/core'
import { userEvents } from '@splitter/schema'
import * as LocalAuthentication from 'expo-local-authentication'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, Platform, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { pullInbox } from '../../lib/actions.ts'
import { api, type SessionRow } from '../../lib/api.ts'
import { API_URL } from '../../lib/config.ts'
import { registerForPush } from '../../lib/notifications'
import { usePrefs } from '../../lib/prefs.ts'
import { deleteAccount, signOut } from '../../lib/auth.ts'
import { relative } from '../../lib/dates.ts'
import { profile$ } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { seedBusyGroup, seedTransactions } from '../../lib/stress.ts'
import { rise } from '../../ui/motion.ts'
import { AssistantsSection } from '../../features/assistants.tsx'
import { LegalFooter } from '../../features/legal.tsx'
import { Avatar, Button, Divider, Input, Row, SectionHeader, Segmented, Text, Tile, Toggle } from '../../ui/primitives.tsx'

const SAMPLES = [
  {
    label: 'Swiggy · HDFC card',
    from: 'alerts@hdfcbank.net',
    subject: 'Alert : Update on your HDFC Bank Credit Card',
    text: () => `Dear Card Member, Thank you for using your HDFC Bank Credit Card ending 4521 for Rs ${(400 + Math.round(Math.random() * 1600)).toLocaleString('en-IN')}.00 at SWIGGY on ${new Date().toLocaleDateString('en-GB').replace(/\//g, '-')} ${new Date().toTimeString().slice(0, 8)}. Authorization code:- 123456.`,
  },
  {
    label: 'Blinkit · UPI',
    from: 'alerts@axisbank.com',
    subject: 'Debit transaction alert for Axis Bank A/c',
    text: () => `INR ${(200 + Math.round(Math.random() * 900)).toFixed(2)} was debited from your A/c no. XX3456.\nTransaction Info: UPI/P2M/${Date.now()}/BLINKIT`,
  },
  {
    label: 'Uber · ICICI card',
    from: 'credit_cards@icicibank.com',
    subject: 'Transaction alert for your ICICI Bank Credit Card',
    text: () => `Your ICICI Bank Credit Card XX0007 has been used for a transaction of INR ${(150 + Math.round(Math.random() * 500)).toFixed(2)} on ${new Date().toDateString().slice(4)} at 19:30:11. Info: UBER INDIA SYSTEMS PVT.`,
  },
]

export default function Me() {
  const t = useTheme()
  const userStore = useUserStore()
  const profile = userStore.useQuery(profile$)
  const prefs = usePrefs()
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [identities, setIdentities] = useState<{ provider: string; email: string | null }[]>([])
  const [vpa, setVpa] = useState(profile?.upiVpa ?? '')
  const [name, setName] = useState(profile?.name ?? '')
  const [dev, setDev] = useState(false)
  const [notif, setNotif] = useState<string>('…')

  useEffect(() => {
    setVpa(profile?.upiVpa ?? '')
    setName(profile?.name ?? '')
  }, [profile?.upiVpa, profile?.name])

  const loadSessions = () =>
    api
      .sessions()
      .then((r) => setSessions(r.sessions))
      .catch(() => {})
  useEffect(() => {
    loadSessions()
    api
      .me()
      .then((r) => setIdentities(r.identities ?? []))
      .catch(() => {})
    api.health().then((h) => setDev(h.dev)).catch(() => {})
    if (Platform.OS !== 'web') Notifications.getPermissionsAsync().then((p) => setNotif(p.status))
  }, [])

  const saveProfile = () => {
    if (vpa && !isValidVpa(vpa)) return toast('That UPI ID looks off', 'alert-circle')
    if (!profile) return
    userStore.commit(userEvents.profileSet({ ...profile, name: name.trim() || profile.name, upiVpa: vpa.trim() || null, at: Date.now() }))
    api.updateMe({ name: name.trim() || undefined, upiVpa: vpa.trim() || null }).catch(() => {})
    toast('Profile saved')
  }

  const enableNotifications = async () => {
    const r = await registerForPush(true)
    setNotif(r.status)
    toast(r.token ? 'Notifications on. One tap to split.' : (r.reason ?? `Permission ${r.status}`), r.token ? 'checkmark-circle' : 'information-circle')
  }

  const toggleLock = async (v: boolean) => {
    if (v) {
      const ok = await LocalAuthentication.hasHardwareAsync()
      if (!ok) return toast('No Face ID / fingerprint on this device', 'alert-circle')
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Enable app lock' })
      if (!r.success) return
    }
    prefs.set({ appLock: v })
  }

  const simulate = async (s: (typeof SAMPLES)[number]) => {
    try {
      const r = await api.devIngest({ from: s.from, subject: s.subject, text: s.text() })
      if (r.status !== 'imported') return toast(`Not imported: ${r.status}`, 'alert-circle')
      await pullInbox()
      toast(r.notified ? 'Bank alert parsed · push sent' : 'Bank alert parsed · it’s on your Spend tab')
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    }
  }

  return (
    <Screen art="flow" artHeight={300} header={<Header title="" />}>
      <Animated.View entering={rise(0, 48)} style={{ alignItems: 'center', gap: 8, marginTop: 24 }}>
        <Avatar name={profile?.name ?? '?'} size={88} active />
        <Text variant="display" tone="accent" style={{ marginTop: 6 }}>
          {profile?.name}
        </Text>
        {profile?.upiVpa ? (
          <Text variant="body" tone="secondary">
            {profile.upiVpa}
          </Text>
        ) : null}
      </Animated.View>

      <SectionHeader title="Profile" />
      <View style={{ gap: 14 }}>
        <Input label="Name" value={name} onChangeText={setName} />
        <Input label="UPI ID" value={vpa} onChangeText={setVpa} autoCapitalize="none" autoCorrect={false} placeholder="you@okhdfc" hint="Shown to friends so they can pay you back via any UPI app." />
        <Button title="Save" size="md" variant="secondary" onPress={saveProfile} />
      </View>

      <SectionHeader title="Automation" />
      <View>
        <Row
          left={<Tile icon="mail" size={40} />}
          title="Mail & bank alerts"
          subtitle="Forward bank alerts to Splitter"
          right={<Ionicons name="chevron-forward" size={18} color={t.textTertiary} />}
          onPress={() => router.push('/mail')}
        />
        {/* push needs the phone app */}
        {Platform.OS !== 'web' ? (
          <>
            <Divider inset={54} />
            <Row
              left={<Tile icon="notifications" size={40} />}
              title="Split notifications"
              subtitle={notif === 'granted' ? 'On · one tap to split new spends' : 'Off'}
              right={notif === 'granted' ? <Ionicons name="checkmark-circle" size={22} color={t.accent} /> : <Button title="Turn on" size="sm" onPress={enableNotifications} />}
            />
          </>
        ) : null}
        <Divider inset={54} />
        <Row
          left={<Tile icon="pricetags" size={40} />}
          title="Budgets"
          right={<Ionicons name="chevron-forward" size={18} color={t.textTertiary} />}
          onPress={() => router.push('/budgets')}
        />
      </View>

      <SectionHeader title="Appearance" />
      <View style={{ gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="bodyStrong">Theme</Text>
          <Segmented
            value={prefs.theme}
            onChange={(theme) => prefs.set({ theme, themeChosen: true })}
            options={[
              { value: 'black', label: 'Black' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="bodyStrong">Hide amounts</Text>
          <Toggle value={prefs.hideAmounts} onChange={(v) => prefs.set({ hideAmounts: v })} />
        </View>
        {Platform.OS !== 'web' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text variant="bodyStrong">Face ID lock</Text>
            <Toggle value={prefs.appLock} onChange={toggleLock} />
          </View>
        ) : null}
      </View>

      {dev && __DEV__ ? (
        <>
          <SectionHeader title="Developer" />
          <View style={{ gap: 10 }}>
            <Text variant="caption" tone="secondary">
              Simulate a bank alert email: the server parses it, files it in your inbox and sends a push.
            </Text>
            {SAMPLES.map((s) => (
              <Button key={s.label} testID={`simulate-${s.label}`} title={s.label} size="md" variant="secondary" onPress={() => simulate(s)} />
            ))}
            <Text variant="caption" tone="secondary" style={{ marginTop: 10 }}>
              Load test: floods this account with data to check the app stays smooth. Use a test account.
            </Text>
            <Button
              testID="stress-txns"
              title="Add 5,000 transactions"
              size="md"
              variant="secondary"
              onPress={async () => {
                toast('Adding 5,000 transactions…', 'information-circle')
                const r = await seedTransactions()
                toast(`Added ${r.events.toLocaleString('en-IN')} in ${(r.ms / 1000).toFixed(1)}s`)
              }}
            />
            <Button
              testID="stress-group"
              title="Add a group with 1,500 expenses"
              size="md"
              variant="secondary"
              onPress={async () => {
                toast('Creating a busy group…', 'information-circle')
                const r = await seedBusyGroup()
                toast(`Added ${r.events.toLocaleString('en-IN')} group events in ${(r.ms / 1000).toFixed(1)}s`)
              }}
            />
            <Text variant="caption" tone="tertiary" style={{ marginTop: 6 }}>
              Server: {API_URL}
            </Text>
          </View>
        </>
      ) : null}

      <AssistantsSection />

      <SectionHeader title="Account" />
      {identities.length ? (
        <Text variant="caption" tone="secondary" style={{ marginBottom: 6 }}>
          Signed in with {identities.map((i) => (i.provider === 'email' ? i.email : `${i.provider[0]!.toUpperCase()}${i.provider.slice(1)}${i.email ? ` (${i.email})` : ''}`)).join(', ')}
        </Text>
      ) : null}
      <View>
        {sessions.map((sess, i) => (
          <View key={sess.id}>
            {i > 0 ? <Divider inset={54} /> : null}
            <Row
              left={<Tile icon={sess.platform === 'ios' ? 'phone-portrait' : sess.platform === 'android' ? 'phone-portrait-outline' : 'desktop-outline'} size={40} />}
              title={sess.deviceName ?? 'Unknown device'}
              subtitle={sess.current ? 'This device' : `Last active ${relative(sess.lastUsedAt)}`}
              right={
                sess.current ? null : (
                  <Button
                    title="Sign out"
                    size="sm"
                    variant="secondary"
                    onPress={async () => {
                      await api.revokeSession(sess.id).catch((e) => toast((e as Error).message, 'alert-circle'))
                      loadSessions()
                    }}
                  />
                )
              }
            />
          </View>
        ))}
      </View>

      <View style={{ marginTop: 20, gap: 10 }}>
        <Button
          testID="sign-out"
          title="Sign out"
          variant="secondary"
          onPress={() =>
            Alert.alert('Sign out?', 'Your data stays in your account. This phone’s offline copy is erased.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
            ])
          }
        />
        {sessions.length > 1 ? (
          <Button
            title="Sign out everywhere"
            variant="secondary"
            onPress={() =>
              Alert.alert('Sign out of every device?', 'Including this one.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Sign out everywhere', style: 'destructive', onPress: () => signOut({ everywhere: true }) },
              ])
            }
          />
        ) : null}
        <Button
          testID="delete-account"
          title="Delete account"
          variant="danger"
          onPress={() =>
            Alert.alert(
              'Delete your account?',
              'This permanently deletes your profile, personal transactions, budgets and mail connection, and disconnects Gmail. Expenses you shared in groups stay visible to the other members. This cannot be undone.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete forever',
                  style: 'destructive',
                  onPress: () =>
                    deleteAccount()
                      .then(() => toast('Account deleted'))
                      .catch((e) => toast((e as Error).message, 'alert-circle')),
                },
              ],
            )
          }
        />
      </View>
      <LegalFooter />
    </Screen>
  )
}
