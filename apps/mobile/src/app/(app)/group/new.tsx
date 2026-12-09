import { isValidVpa } from '@splitter/core'
import { router } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { createGroup } from '../../../lib/actions.ts'
import { fonts, radius, useTheme } from '../../../theme/index.tsx'
import { rise } from '../../../ui/motion.ts'
import { Header, toast } from '../../../ui/layout.tsx'
import { Avatar, Button, Chip, Divider, IconButton, Input, Text } from '../../../ui/primitives.tsx'

const KINDS = [
  { value: 'home', label: 'Home', emoji: '🏠' },
  { value: 'trip', label: 'Trip', emoji: '✈️' },
  { value: 'couple', label: 'Couple', emoji: '❤️' },
  { value: 'friends', label: 'Friends', emoji: '👥' },
  { value: 'other', label: 'Other', emoji: '✨' },
] as const
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'THB', 'SGD', 'AED', 'JPY']

export default function NewGroup() {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<(typeof KINDS)[number]['value']>('home')
  const [currency, setCurrency] = useState('INR')
  const [members, setMembers] = useState<{ name: string; upiVpa: string }[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const addDraft = () => {
    const n = draft.trim()
    if (!n) return
    const [person, vpa] = n.split(/\s+(?=\S+@\S+$)/)
    setMembers([...members, { name: person!.trim(), upiVpa: vpa && isValidVpa(vpa) ? vpa : '' }])
    setDraft('')
  }

  const create = async () => {
    if (!name.trim()) return toast('Give the group a name', 'alert-circle')
    setBusy(true)
    try {
      const all = draft.trim() ? [...members, { name: draft.trim(), upiVpa: '' }] : members
      const id = await createGroup({ name: name.trim(), emoji: KINDS.find((k) => k.value === kind)?.emoji ?? '👥', kind, currency, members: all.map((m) => ({ name: m.name, upiVpa: m.upiVpa || null })) })
      router.dismiss()
      router.push(`/group/${id}`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <Header modal title="New group" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ padding: 20, gap: 24 }}>
          <Animated.View entering={rise(0, 48)}>
            <Text variant="display" tone="accent">
              Who’s splitting?
            </Text>
            <Text variant="body" tone="secondary" style={{ marginTop: 8 }}>
              A flat, a trip, or just you and one friend.
            </Text>
          </Animated.View>

          <Input testID="group-name" label="Name" placeholder="Koramangala flat" value={name} onChangeText={setName} autoFocus autoCapitalize="words" />

          <View style={{ gap: 10 }}>
            <Text variant="label" tone="secondary">
              Type
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {KINDS.map((k) => (
                <Chip
                  key={k.value}
                  label={k.label}
                  selected={kind === k.value}
                  onPress={() => setKind(k.value)}
                />
              ))}
            </View>
          </View>

          {kind === 'trip' ? (
            <Animated.View entering={FadeIn} style={{ gap: 10 }}>
              <Text variant="label" tone="secondary">
                Currency
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {CURRENCIES.map((c) => (
                  <Chip key={c} label={c} selected={currency === c} onPress={() => setCurrency(c)} />
                ))}
              </ScrollView>
            </Animated.View>
          ) : null}

          <View style={{ gap: 10 }}>
            <Text variant="label" tone="secondary">
              Members
            </Text>
            <Text variant="caption" tone="secondary">
              Add people by name. They can join later with an invite link and take over their spot. Put a UPI ID after the name (“Rahul rahul@okaxis”) for one-tap settle-ups.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput
                testID="member-input"
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={addDraft}
                placeholder="Name (and UPI ID)"
                placeholderTextColor={t.textTertiary}
                returnKeyType="done"
                blurOnSubmit={false}
                autoCapitalize="words"
                keyboardAppearance={t.scheme}
                style={{ flex: 1, height: 50, borderRadius: radius.md, backgroundColor: t.surface, paddingHorizontal: 16, color: t.text, fontSize: 16, fontFamily: fonts.textMedium }}
              />
              <IconButton testID="add-member" icon="add" label="Add member" tone="accent" size={50} onPress={addDraft} />
            </View>
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                <Avatar name="You" size={36} active />
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  You
                </Text>
              </View>
              {members.map((m, i) => (
                <Animated.View key={`${m.name}-${i}`} entering={rise(0)} exiting={FadeOut.duration(150)} layout={LinearTransition.duration(250)}>
                  <Divider inset={48} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                    <Avatar name={m.name} size={36} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyStrong">{m.name}</Text>
                      {m.upiVpa ? (
                        <Text variant="caption" tone="secondary">
                          {m.upiVpa}
                        </Text>
                      ) : null}
                    </View>
                    <IconButton icon="close" label={`Remove ${m.name}`} size={30} tone="clear" onPress={() => setMembers(members.filter((_, j) => j !== i))} />
                  </View>
                </Animated.View>
              ))}
            </View>
          </View>
        </ScrollView>
        <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), paddingTop: 8 }}>
          <Button testID="create-group" title="Create group" loading={busy} onPress={create} />
        </View>
      </KeyboardAvoidingView>
    </View>
  )
}
