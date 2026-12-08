import { Ionicons } from '@expo/vector-icons'
import { isValidVpa } from '@splitter/core'
import { userEvents } from '@splitter/schema'
import * as LocalAuthentication from 'expo-local-authentication'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { pullInbox } from '../../../lib/actions.ts'
import { api } from '../../../lib/api.ts'
import { API_URL } from '../../../lib/config.ts'
import { registerForPush } from '../../../lib/notifications.ts'
import { usePrefs } from '../../../lib/prefs.ts'
import { useSession } from '../../../lib/session.ts'
import { profile$ } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { useTheme } from '../../../theme/index.tsx'
import { Screen, toast } from '../../../ui/layout.tsx'
import { rise } from '../../../ui/motion.ts'
import { Avatar, Button, Divider, Input, Row, SectionHeader, Segmented, Text, Tile, Toggle } from '../../../ui/primitives.tsx'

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
  const signOut = useSession((s) => s.signOut)
  const [vpa, setVpa] = useState(profile?.upiVpa ?? '')
  const [name, setName] = useState(profile?.name ?? '')
  const [dev, setDev] = useState(false)
  const [notif, setNotif] = useState<string>('…')

  useEffect(() => {
    setVpa(profile?.upiVpa ?? '')
    setName(profile?.name ?? '')
  }, [profile?.upiVpa, profile?.name])

  useEffect(() => {
    api.health().then((h) => setDev(h.dev)).catch(() => {})
    Notifications.getPermissionsAsync().then((p) => setNotif(p.status))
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
      toast(r.notified ? 'Bank alert parsed · push sent' : 'Bank alert parsed · check “To review”')
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    }
  }

  return (
    <Screen tabBar tone="lilac" art="arcs" artHeight={300}>
      <Animated.View entering={rise(0, 48)} style={{ alignItems: 'center', gap: 8, marginTop: 72 }}>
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
          subtitle="Gmail or forwarding address"
          right={<Ionicons name="chevron-forward" size={18} color={t.textTertiary} />}
          onPress={() => router.push('/mail')}
        />
        <Divider inset={54} />
        <Row
          left={<Tile icon="notifications" size={40} />}
          title="Split notifications"
          subtitle={notif === 'granted' ? 'On · one tap to split new spends' : 'Off'}
          right={notif === 'granted' ? <Ionicons name="checkmark-circle" size={22} color={t.accent} /> : <Button title="Turn on" size="sm" onPress={enableNotifications} />}
        />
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
          <Text variant="bodyStrong">Background</Text>
          <Segmented
            value={prefs.theme}
            onChange={(theme) => prefs.set({ theme })}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'black', label: 'Black' },
            ]}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="bodyStrong">Hide amounts</Text>
          <Toggle value={prefs.hideAmounts} onChange={(v) => prefs.set({ hideAmounts: v })} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="bodyStrong">Face ID lock</Text>
          <Toggle value={prefs.appLock} onChange={toggleLock} />
        </View>
      </View>

      {dev ? (
        <>
          <SectionHeader title="Developer" />
          <View style={{ gap: 10 }}>
            <Text variant="caption" tone="secondary">
              Simulate a bank alert email: the server parses it, files it in your inbox and sends a push.
            </Text>
            {SAMPLES.map((s) => (
              <Button key={s.label} testID={`simulate-${s.label}`} title={s.label} size="md" variant="secondary" onPress={() => simulate(s)} />
            ))}
            <Text variant="caption" tone="tertiary" style={{ marginTop: 6 }}>
              Server: {API_URL}
            </Text>
          </View>
        </>
      ) : null}

      <View style={{ marginTop: 28 }}>
        <Button
          title="Sign out"
          variant="danger"
          onPress={() =>
            Alert.alert('Sign out?', 'Your data stays synced to your account.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
            ])
          }
        />
      </View>
    </Screen>
  )
}
