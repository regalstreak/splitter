import { isValidVpa } from '@splitter/core'
import * as AppleAuthentication from 'expo-apple-authentication'
import { useEffect, useState, type ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { api, type AuthMethods, type SignInResult } from '../lib/api.ts'
import { appleAvailable, completeSignIn, devSignIn, sendEmailCode, signInWithApple, signInWithGoogle, verifyEmailCode } from '../lib/auth.ts'
import { KeyScope, useTheme, type KeyName } from '../theme/index.tsx'
import { Field, Mark } from '../ui/art.tsx'
import { Header, toast } from '../ui/layout.tsx'
import { fadeBody, rise } from '../ui/motion.ts'
import { Button, Input, Text } from '../ui/primitives.tsx'

const PAGES: { key: KeyName; title: string; body: string }[] = [
  { key: 'violet', title: 'Card swiped? Split it from the notification.', body: 'One tap sends it to your flat. No typing.' },
  { key: 'sky', title: 'Your bank alerts become your spend log.', body: 'Connect Gmail or forward alerts. HDFC, Axis, ICICI, SBI and more.' },
  { key: 'peach', title: 'Only your share counts.', body: 'Split a ₹3,000 dinner four ways and you spent ₹750. Budgets agree.' },
]
const PAGE_MS = 4200

/** Story timer: one thin segment per page, the current one filling linearly. */
const Timer = ({ index, count }: { index: number; count: number }) => {
  const p = useSharedValue(0)
  useEffect(() => {
    p.value = 0
    p.value = withTiming(1, { duration: PAGE_MS, easing: Easing.linear })
  }, [index, p])
  const fill = useAnimatedStyle(() => ({ width: `${p.value * 100}%` }))
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden' }}>
          {i < index ? <View style={{ flex: 1, backgroundColor: '#FFFFFF' }} /> : i === index ? <Animated.View style={[{ height: 4, backgroundColor: '#FFFFFF' }, fill]} /> : null}
        </View>
      ))}
    </View>
  )
}

const Story = ({ onStart, google, onGoogle }: { onStart: () => void; google: boolean; onGoogle: () => void }) => {
  const insets = useSafeAreaInsets()
  const [page, setPage] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setPage((p) => (p + 1) % PAGES.length), PAGE_MS)
    return () => clearTimeout(timer)
  }, [page])
  const cur = PAGES[page]!
  return (
    <KeyScope k={cur.key}>
      <StoryPage page={page} insets={insets} setPage={setPage} onStart={onStart} google={google} onGoogle={onGoogle} />
    </KeyScope>
  )
}

const StoryPage = ({
  page,
  insets,
  setPage,
  onStart,
  google,
  onGoogle,
}: {
  page: number
  insets: { top: number; bottom: number }
  setPage: (n: number) => void
  onStart: () => void
  google: boolean
  onGoogle: () => void
}) => {
  const t = useTheme()
  const cur = PAGES[page]!
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Field key={`top-${page}`} kind="aurora" height={300} />
      <Field key={`bottom-${page}`} kind="aurora" height={260} style={{ top: undefined, bottom: 0, transform: [{ rotate: '180deg' }] }} />
      <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 24, gap: 18 }}>
        <Timer index={page} count={PAGES.length} />
        <View style={{ alignItems: 'center' }}>
          <Mark size={32} />
        </View>
      </View>
      {/* tap left / right halves to step through, like a story */}
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <Pressable accessibilityLabel="Previous" style={{ flex: 1 }} onPress={() => setPage(Math.max(0, page - 1))} />
        <Pressable accessibilityLabel="Next" style={{ flex: 2 }} onPress={() => setPage((page + 1) % PAGES.length)} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 32, right: 32, top: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' }}>
          <Animated.View key={`t-${page}`} entering={rise(0, 48)}>
            <Text variant="title" tone="accent" style={{ textAlign: 'center' }}>
              {cur.title}
            </Text>
          </Animated.View>
          <Animated.View key={`b-${page}`} entering={fadeBody(800)}>
            <Text variant="body" tone="secondary" style={{ textAlign: 'center', marginTop: 16 }}>
              {cur.body}
            </Text>
          </Animated.View>
        </View>
      </View>
      <View style={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 16, gap: 10 }}>
        <Button testID="get-started" title="Get started" variant="white" onPress={onStart} />
        {google ? <Button title="Continue with Google" icon="logo-google" variant="secondary" onPress={onGoogle} /> : null}
      </View>
    </View>
  )
}

type Step = 'intro' | 'methods' | 'email' | 'code' | 'profile'

const Shell = ({ title, body, onBack, children, footer }: { title: string; body?: string; onBack: () => void; children?: ReactNode; footer?: ReactNode }) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Field kind="glow" height={420} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Header onBack={onBack} />
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: 24, paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          <Animated.View entering={rise(0, 48)}>
            <Text variant="display" tone="accent">
              {title}
            </Text>
          </Animated.View>
          {body ? (
            <Animated.View entering={fadeBody(400)}>
              <Text variant="body" tone="secondary" style={{ marginTop: 10 }}>
                {body}
              </Text>
            </Animated.View>
          ) : null}
          <Animated.View entering={rise(2, 16, 150)} style={{ gap: 14, marginTop: 32 }}>
            {children}
          </Animated.View>
          <View style={{ flex: 1 }} />
          <View style={{ gap: 10, marginTop: 28 }}>{footer}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

export default function Onboarding() {
  const [step, setStep] = useState<Step>('intro')
  const [methods, setMethods] = useState<AuthMethods | null>(null)
  const [apple, setApple] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [devCode, setDevCode] = useState<string | null>(null)
  const [pending, setPending] = useState<SignInResult | null>(null)
  const [name, setName] = useState('')
  const [vpa, setVpa] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [, tick] = useState(0)

  useEffect(() => {
    api
      .health()
      .then((h) => setMethods(h.auth ?? { email: false, google: h.googleConfigured, apple: false, devSignup: false }))
      .catch(() => setMethods(null))
    appleAvailable().then(setApple)
  }, [])
  useEffect(() => {
    if (step !== 'code') return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [step])

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setBusy(null)
    }
  }

  /** New accounts set a name (and optionally a UPI ID) before entering the app. */
  const signedIn = async (r: SignInResult | null) => {
    if (!r) return
    if (r.isNew) {
      setPending(r)
      setName(r.user.name && r.user.name !== r.user.email?.split('@')[0] ? r.user.name : '')
      setStep('profile')
    } else await completeSignIn(r)
  }

  const sendCode = () =>
    run('send', async () => {
      const res = await sendEmailCode(email)
      setDevCode(res.devCode ?? null)
      setCode('')
      setResendAt(Date.now() + 30_000)
      setStep('code')
    })

  const verify = (value = code) =>
    run('verify', async () => {
      if (!/^\d{6}$/.test(value)) throw new Error('Enter the 6-digit code from the email.')
      await signedIn(await verifyEmailCode(email, value))
    })

  const saveProfile = () =>
    run('profile', async () => {
      if (!pending) return
      if (!name.trim()) throw new Error('What should we call you?')
      if (vpa && !isValidVpa(vpa)) throw new Error('That UPI ID looks off (e.g. neil@okhdfc)')
      await api.updateMeAs(pending.token, { name: name.trim(), upiVpa: vpa.trim() || null })
      await completeSignIn({ ...pending, user: { ...pending.user, name: name.trim(), upiVpa: vpa.trim() || null } }, name.trim())
    })

  if (step === 'intro') return <Story onStart={() => setStep('methods')} google={false} onGoogle={() => {}} />

  if (step === 'methods') {
    const none = methods && !methods.email && !methods.google && !(methods.apple && apple) && !(__DEV__ && methods.devSignup)
    return (
      <Shell
        title="Sign in to Splitter"
        body="Your groups and spends sync across your devices. We never post or send anything for you."
        onBack={() => setStep('intro')}
      >
        {methods === null ? <Text tone="secondary">Can’t reach the server. Check your connection and try again.</Text> : null}
        {none ? <Text tone="secondary">Sign-in isn’t configured on this server yet.</Text> : null}
        {apple && methods?.apple ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
            cornerRadius={27}
            style={{ height: 54 }}
            onPress={() => run('apple', async () => signedIn(await signInWithApple()))}
          />
        ) : null}
        {methods?.google ? (
          <Button title="Continue with Google" icon="logo-google" variant="white" loading={busy === 'google'} onPress={() => run('google', async () => signedIn(await signInWithGoogle()))} />
        ) : null}
        {methods?.email ? <Button testID="continue-email" title="Continue with email" icon="mail" variant="secondary" onPress={() => setStep('email')} /> : null}
        {__DEV__ && methods?.devSignup ? (
          <Button
            testID="dev-account"
            title="Test account (local server only)"
            variant="ghost"
            loading={busy === 'dev'}
            onPress={() => run('dev', async () => signedIn(await devSignIn('Tester')))}
          />
        ) : null}
        <Text variant="caption" tone="tertiary" style={{ marginTop: 8 }}>
          By continuing you agree to the Terms and Privacy Policy. Bank emails are read only to find transactions.
        </Text>
      </Shell>
    )
  }

  if (step === 'email') {
    return (
      <Shell
        title="What’s your email?"
        body="We’ll send a 6-digit code. No password needed."
        onBack={() => setStep('methods')}
        footer={<Button testID="send-code" title="Send code" onPress={sendCode} loading={busy === 'send'} disabled={!email.includes('@')} />}
      >
        <Input
          testID="email-input"
          placeholder="you@example.com"
          value={email}
          onChangeText={setEmail}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          keyboardType="email-address"
          returnKeyType="send"
          onSubmitEditing={sendCode}
        />
      </Shell>
    )
  }

  if (step === 'code') {
    const wait = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000))
    return (
      <Shell
        title="Check your email"
        body={`Enter the code we sent to ${email.trim()}. It expires in 10 minutes.`}
        onBack={() => setStep('email')}
        footer={
          <>
            <Button testID="verify-code" title="Continue" onPress={() => verify()} loading={busy === 'verify'} disabled={code.length !== 6} />
            <Button title={wait ? `Resend code in ${wait}s` : 'Resend code'} variant="ghost" disabled={wait > 0 || busy !== null} onPress={sendCode} />
          </>
        }
      >
        <Input
          testID="code-input"
          placeholder="000000"
          value={code}
          onChangeText={(v) => {
            const digits = v.replace(/\D/g, '').slice(0, 6)
            setCode(digits)
            if (digits.length === 6) verify(digits)
          }}
          autoFocus
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={6}
          style={{ fontSize: 28, letterSpacing: 10, textAlign: 'center', height: 64 }}
        />
        {__DEV__ && devCode ? (
          <Text variant="caption" tone="tertiary">
            Local server code: {devCode}
          </Text>
        ) : null}
      </Shell>
    )
  }

  return (
    <Shell
      title="What should we call you?"
      body="Friends see this name on shared bills."
      onBack={() => {
        setPending(null)
        setStep('methods')
      }}
      footer={<Button testID="create-account" title="Done" onPress={saveProfile} loading={busy === 'profile'} />}
    >
      <Input testID="name-input" label="Name" placeholder="Neil" value={name} onChangeText={setName} autoFocus autoCapitalize="words" returnKeyType="next" />
      <Input
        testID="vpa-input"
        label="UPI ID (optional)"
        placeholder="neil@okhdfc"
        value={vpa}
        onChangeText={setVpa}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        returnKeyType="done"
        onSubmitEditing={saveProfile}
        hint="Friends can pay you back in one tap from any UPI app."
      />
    </Shell>
  )
}
