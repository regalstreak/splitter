import { Ionicons } from '@expo/vector-icons'
import { formatMoney, parseAmount, upiPayUrl } from '@splitter/core'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, Linking, Platform, ScrollView, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { recordSettlement } from '../../../../lib/actions.ts'
import { useGroupSummary } from '../../../../lib/hub.tsx'
import { useGroupStore } from '../../../../lib/stores.ts'
import { fonts, radius, useTheme } from '../../../../theme/index.tsx'
import { Keypad } from '../../../../ui/keypad.tsx'
import { Header, Money, toast } from '../../../../ui/layout.tsx'
import { Avatar, Button, Empty, Tap, Text } from '../../../../ui/primitives.tsx'

export default function SettleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <View style={{ flex: 1 }}>
      <Header modal title="Settle up" />
      <Suspense fallback={<ActivityIndicator style={{ marginTop: 40 }} />}>
        <Settle id={id!} />
      </Suspense>
    </View>
  )
}

const Settle = ({ id }: { id: string }) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ from?: string; to?: string; amount?: string }>()
  const store = useGroupStore(id)
  const summary = useGroupSummary(id)
  const me = summary?.myMemberId ?? null
  const currency = summary?.currency ?? 'INR'
  const members = summary?.members ?? []

  // debts involving me first
  const options = useMemo(() => (summary?.debts ?? []).filter((d) => d.from === me || d.to === me), [summary, me])
  const [pick, setPick] = useState(() => {
    if (params.from && params.to) return { from: params.from, to: params.to }
    const d = options[0]
    return d ? { from: d.from, to: d.to } : null
  })
  // the group can load after the first render (refresh / deep link): default to the first debt then
  useEffect(() => {
    if (pick) return
    const d = options[0]
    if (d) setPick({ from: d.from, to: d.to })
  }, [options, pick])
  const suggested = (summary?.debts ?? []).find((d) => d.from === pick?.from && d.to === pick?.to)?.amount
  const [amount, setAmount] = useState(params.amount ? String(Number(params.amount) / 100) : suggested ? String(suggested / 100) : '')
  const pendingUpi = useRef(false)

  useEffect(() => {
    if (!params.amount && suggested) setAmount(String(suggested / 100))
  }, [pick?.from, pick?.to]) // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (mid: string) => (mid === me ? 'You' : (members.find((m) => m.id === mid)?.name ?? '?'))
  const realName = (mid: string) => members.find((m) => m.id === mid)?.name ?? '?'
  const [dirty, setDirty] = useState(false)
  const onKey = (v: string) => {
    // first key replaces the suggested amount
    if (!dirty) {
      setDirty(true)
      const typed = v.slice(amount.length)
      setAmount(v.length < amount.length ? v : typed === '.' ? '0.' : typed)
      return
    }
    setAmount(v)
  }
  const minor = parseAmount(amount, currency) ?? 0
  const payee = members.find((m) => m.id === pick?.to)
  const iPay = pick?.from === me

  const record = (method: 'upi' | 'cash') => {
    if (!pick || !me || minor <= 0) return
    recordSettlement(store, me, { from: pick.from, to: pick.to, amount: minor, currency, method })
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    toast(`Recorded ${formatMoney(minor, currency)} · ${nameOf(pick.from)} → ${nameOf(pick.to)}`)
    router.back()
  }

  // After returning from the UPI app, confirm the payment went through.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !pendingUpi.current) return
      pendingUpi.current = false
      Alert.alert('Did the payment go through?', `${formatMoney(minor, currency)} to ${payee?.name}`, [
        { text: 'No', style: 'cancel' },
        { text: 'Yes, record it', onPress: () => record('upi') },
      ])
    })
    return () => sub.remove()
  })

  const payViaUpi = async () => {
    if (!payee?.upiVpa) return
    const url = upiPayUrl({ vpa: payee.upiVpa, name: payee.name, amount: minor, note: `Splitter · ${summary?.name ?? ''}`.trim(), currency })
    // Android 11+ hides other apps from canOpenURL unless the manifest declares them, so it says
    // "no" even with GPay installed. Just try to open the link; a failure means no UPI app.
    if (Platform.OS !== 'android' && !(await Linking.canOpenURL(url).catch(() => false))) return toast('No UPI app found on this device', 'alert-circle')
    pendingUpi.current = true
    try {
      await Linking.openURL(url)
    } catch {
      pendingUpi.current = false
      toast('No UPI app found on this device', 'alert-circle')
    }
  }

  if (!summary || !me) return null
  if (!pick)
    return <Empty title="Nothing to settle" body="You don’t owe anyone here, and nobody owes you." action={<Button title="Done" size="md" variant="white" onPress={() => router.back()} />} />

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, gap: 18 }}>
        {options.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {options.map((d) => {
              const active = d.from === pick.from && d.to === pick.to
              const other = d.from === me ? d.to : d.from
              return (
                <Tap
                  key={`${d.from}-${d.to}`}
                  onPress={() => setPick({ from: d.from, to: d.to })}
                  haptic="select"
                  accessibilityLabel={nameOf(other)}
                  style={{ padding: 12, borderRadius: radius.md, backgroundColor: active ? t.surface2 : t.surface, alignItems: 'center', gap: 6, width: 104 }}
                >
                  <Avatar name={realName(other)} size={36} active={active} />
                  <Text variant="caption" numberOfLines={1}>
                    {nameOf(other)}
                  </Text>
                  <Text variant="caption" tone={d.from === me ? 'primary' : 'accent'} style={{ fontFamily: fonts.textBold }}>
                    {formatMoney(d.amount, currency)}
                  </Text>
                </Tap>
              )
            })}
          </ScrollView>
        ) : null}

        <Animated.View key={`${pick.from}-${pick.to}`} entering={FadeIn} style={{ alignItems: 'center', gap: 14, paddingVertical: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
            <View style={{ alignItems: 'center', gap: 6 }}>
              <Avatar name={realName(pick.from)} size={56} />
              <Text variant="label">{nameOf(pick.from)}</Text>
            </View>
            <Ionicons name="arrow-forward" size={22} color={t.textSecondary} />
            <View style={{ alignItems: 'center', gap: 6 }}>
              <Avatar name={realName(pick.to)} size={56} />
              <Text variant="label">{nameOf(pick.to)}</Text>
            </View>
          </View>
          <Money amount={minor} currency={currency} variant="hero" tone="accent" />
        </Animated.View>
        <Keypad value={amount} onChange={onKey} />
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), paddingTop: 10, gap: 10 }}>
        {iPay && payee?.upiVpa && currency === 'INR' ? (
          <>
            <Button testID="pay-upi" title={`Pay ${payee.name} with UPI`} onPress={payViaUpi} disabled={minor <= 0} />
            <Button title="I paid another way" variant="secondary" onPress={() => record('cash')} disabled={minor <= 0} />
          </>
        ) : (
          <Button testID="record-payment" title={iPay ? 'Record payment' : `Record ${formatMoney(minor, currency)} received`} onPress={() => record('cash')} disabled={minor <= 0} />
        )}
        {iPay && !payee?.upiVpa ? (
          <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
            Add {payee?.name}’s UPI ID in group settings to pay in one tap.
          </Text>
        ) : null}
      </View>
    </View>
  )
}
