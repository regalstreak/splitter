import { isValidVpa } from '@splitter/core'
import { LinearGradient } from 'expo-linear-gradient'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { api } from '../lib/api.ts'
import { API_URL, APP_SCHEME } from '../lib/config.ts'
import { useSession } from '../lib/session.ts'
import { useTheme } from '../theme/index.tsx'
import { toast } from '../ui/layout.tsx'
import { Button, Input, Text } from '../ui/primitives.tsx'

const FEATURES = [
  { emoji: '⚡️', title: 'One-tap splits', body: 'Card swiped? Get a notification and split it with your flat in one tap.' },
  { emoji: '📬', title: 'Reads your bank alerts', body: 'Connect Gmail or forward alerts — transactions show up automatically.' },
  { emoji: '📊', title: 'Spend that adds up', body: 'Only your share counts. Budgets, categories and trends, offline-first.' },
]

export default function Onboarding() {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const signIn = useSession((s) => s.signIn)
  const [step, setStep] = useState<'intro' | 'details'>('intro')
  const [name, setName] = useState('')
  const [vpa, setVpa] = useState('')
  const [busy, setBusy] = useState(false)
  const [google, setGoogle] = useState(false)

  useEffect(() => {
    // Google sign-in is only shown when the server has OAuth configured.
    api
      .health()
      .then((h) => setGoogle(h.googleConfigured))
      .catch(() => setGoogle(false))
  }, [])

  const create = async () => {
    if (!name.trim()) return toast('What should we call you?', 'alert-circle')
    if (vpa && !isValidVpa(vpa)) return toast('That UPI ID looks off (e.g. neil@okhdfc)', 'alert-circle')
    setBusy(true)
    try {
      const res = await api.signup({ name: name.trim(), upiVpa: vpa.trim() || undefined })
      await signIn({ token: res.token, userId: res.user.id, name: res.user.name })
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setBusy(false)
    }
  }

  const withGoogle = async () => {
    const redirect = `${APP_SCHEME}://auth`
    const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/auth/google/start?mode=signin&redirect=${encodeURIComponent(redirect)}`, redirect)
    if (result.type !== 'success') return
    const url = new URL(result.url)
    const token = url.searchParams.get('token')
    const userId = url.searchParams.get('userId')
    if (!token || !userId) return toast(url.searchParams.get('error') ?? 'Sign-in failed', 'alert-circle')
    await signIn({ token, userId, name: url.searchParams.get('name') ?? 'You' })
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <LinearGradient colors={[t.accentSoft, 'transparent']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 420 }} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 48, paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          <Animated.View entering={FadeIn.duration(500)} style={{ gap: 14 }}>
            <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 32 }}>÷</Text>
            </View>
            <Text variant="display" style={{ fontSize: 40, lineHeight: 44 }}>
              Split bills.{'\n'}
              <Text variant="display" tone="accent" style={{ fontSize: 40 }}>
                Track spends.
              </Text>
              {'\n'}Automatically.
            </Text>
          </Animated.View>

          {step === 'intro' ? (
            <View style={{ flex: 1, justifyContent: 'space-between' }}>
              <View style={{ gap: 18, marginTop: 40 }}>
                {FEATURES.map((f, i) => (
                  <Animated.View key={f.title} entering={FadeInDown.delay(150 + i * 90).springify().damping(16)} style={{ flexDirection: 'row', gap: 14 }}>
                    <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontSize: 22 }}>{f.emoji}</Text>
                    </View>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text variant="bodyStrong">{f.title}</Text>
                      <Text variant="label" tone="secondary" style={{ lineHeight: 20 }}>
                        {f.body}
                      </Text>
                    </View>
                  </Animated.View>
                ))}
              </View>
              <Animated.View entering={FadeInDown.delay(500)} style={{ gap: 12, marginTop: 40 }}>
                <Button testID="get-started" title="Get started" onPress={() => setStep('details')} />
                {google ? <Button title="Continue with Google" icon="logo-google" variant="secondary" onPress={withGoogle} /> : null}
              </Animated.View>
            </View>
          ) : (
            <Animated.View entering={FadeInDown.springify().damping(16)} style={{ gap: 18, marginTop: 36 }}>
              <Input testID="name-input" label="Your name" placeholder="Neil" value={name} onChangeText={setName} autoFocus autoCapitalize="words" returnKeyType="next" />
              <Input
                testID="vpa-input"
                label="UPI ID (optional)"
                placeholder="neil@okhdfc"
                value={vpa}
                onChangeText={setVpa}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="go"
                onSubmitEditing={create}
                hint="Friends can settle up with you in one tap from any UPI app."
              />
              <Button testID="create-account" title="Create account" onPress={create} loading={busy} style={{ marginTop: 8 }} />
              <Button title="Back" variant="ghost" onPress={() => setStep('intro')} />
            </Animated.View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}
