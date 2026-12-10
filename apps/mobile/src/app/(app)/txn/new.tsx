import { CATEGORIES, categorize, parseAmount } from '@splitter/core'
import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { addManualTxn } from '../../../lib/actions.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { fonts, useTheme } from '../../../theme/index.tsx'
import { Keypad, useShake } from '../../../ui/keypad.tsx'
import { Header, toast } from '../../../ui/layout.tsx'
import { Button, Chip, Text } from '../../../ui/primitives.tsx'
import Animated from 'react-native-reanimated'

/** Quick manual spend (cash etc.) — counted as personal. Split it later from its detail page. */
export default function NewTxn() {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const userStore = useUserStore()
  const [amount, setAmount] = useState('')
  const [merchant, setMerchant] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const shake = useShake()
  const minor = parseAmount(amount) ?? 0
  const cat = category ?? (merchant ? categorize(merchant) : 'other')

  const save = () => {
    if (minor <= 0) return shake.shake()
    addManualTxn(userStore, { amount: minor, currency: 'INR', merchant: merchant.trim() || 'Cash spend', category: cat, occurredAt: Date.now() })
    toast('Spend added')
    router.back()
  }

  return (
    <View style={{ flex: 1 }}>
      <Header modal title="Add a spend" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Animated.View style={[{ alignItems: 'center' }, shake.style]}>
          <Text variant="hero" tone={amount ? 'accent' : 'tertiary'} style={{ fontVariant: ['tabular-nums'] }}>
            ₹{amount || '0'}
          </Text>
        </Animated.View>
        <TextInput
          value={merchant}
          onChangeText={setMerchant}
          placeholder="Where? (e.g. Chai point)"
          placeholderTextColor={t.textTertiary}
          keyboardAppearance={t.scheme}
          style={{ fontSize: 18, fontFamily: fonts.display, color: t.text, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.borderStrong }}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {CATEGORIES.filter((c) => !['transfers', 'card_payment', 'income', 'investments'].includes(c.id)).map((c) => (
            <Chip key={c.id} label={c.label} selected={c.id === cat} onPress={() => setCategory(c.id)} />
          ))}
        </ScrollView>
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), gap: 12 }}>
        <Keypad value={amount} onChange={setAmount} onSubmit={save} />
        <Button title="Save" onPress={save} />
      </View>
    </View>
  )
}
