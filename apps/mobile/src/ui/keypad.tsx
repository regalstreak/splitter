import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { Pressable, Text as RNText, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated'

import { useTheme } from '../theme/index.tsx'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'] as const

/** Applies a key press to a decimal amount string, enforcing max 2 decimals and 9 digits. */
export const applyKey = (value: string, key: string): string => {
  if (key === '⌫') return value.slice(0, -1)
  if (key === '.') return value.includes('.') ? value : (value || '0') + '.'
  const [whole, frac] = value.split('.')
  if (frac !== undefined && frac.length >= 2) return value
  if (frac === undefined && (whole ?? '').replace(/^0+/, '').length >= 9) return value
  if (value === '0') return key
  return value + key
}

const Key = ({ k, onPress }: { k: string; onPress: (k: string) => void }) => {
  const t = useTheme()
  const scale = useSharedValue(1)
  const bg = useSharedValue(0)
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }], backgroundColor: bg.value ? t.surface2 : 'transparent' }))
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={k === '⌫' ? 'Delete' : k}
      testID={`key-${k === '⌫' ? 'del' : k === '.' ? 'dot' : k}`}
      style={{ flex: 1, height: 62 }}
      onPressIn={() => {
        scale.value = withSpring(0.86, { damping: 20, stiffness: 500 })
        bg.value = 1
      }}
      onPressOut={() => {
        scale.value = withSpring(1, { damping: 12, stiffness: 300 })
        bg.value = 0
      }}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        onPress(k)
      }}
    >
      <Animated.View style={[{ flex: 1, borderRadius: 20, alignItems: 'center', justifyContent: 'center' }, style]}>
        {k === '⌫' ? (
          <Ionicons name="backspace-outline" size={26} color={t.text} />
        ) : (
          <RNText style={{ color: t.text, fontSize: 28, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{k}</RNText>
        )}
      </Animated.View>
    </Pressable>
  )
}

export const Keypad = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <View style={{ gap: 4 }}>
    {[0, 1, 2, 3].map((row) => (
      <View key={row} style={{ flexDirection: 'row', gap: 4 }}>
        {KEYS.slice(row * 3, row * 3 + 3).map((k) => (
          <Key key={k} k={k} onPress={(key) => onChange(applyKey(value, key))} />
        ))}
      </View>
    ))}
  </View>
)

/** Big amount display that wiggles when input is rejected. */
export const useShake = () => {
  const x = useSharedValue(0)
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  const shake = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    x.value = withSequence(withTiming(-10, { duration: 50 }), withTiming(10, { duration: 50 }), withTiming(-6, { duration: 50 }), withTiming(0, { duration: 50 }))
  }
  return { style, shake }
}
