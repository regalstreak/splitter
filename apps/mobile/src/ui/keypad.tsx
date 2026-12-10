import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useEffect, useRef } from 'react'
import { Platform, Pressable, Text as RNText, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated'

import { fonts, useTheme } from '../theme/index.tsx'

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
  const p = useSharedValue(0)
  const pressRgb = t.scheme === 'light' ? '13,17,26' : '255,255,255'
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 - p.value * 0.08 }], backgroundColor: `rgba(${pressRgb},${p.value * 0.08})` }))
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={k === '⌫' ? 'Delete' : k}
      testID={`key-${k === '⌫' ? 'del' : k === '.' ? 'dot' : k}`}
      style={{ flex: 1, height: 62 }}
      onPressIn={() => {
        p.value = withTiming(1, { duration: 70 })
      }}
      onPressOut={() => {
        p.value = withTiming(0, { duration: 220 })
      }}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        onPress(k)
      }}
    >
      <Animated.View style={[{ flex: 1, borderRadius: 31, alignItems: 'center', justifyContent: 'center' }, style]}>
        {k === '⌫' ? (
          <Ionicons name="backspace-outline" size={26} color={t.text} />
        ) : (
          <RNText style={{ color: t.text, fontSize: 30, fontFamily: fonts.hero, fontVariant: ['tabular-nums'] }}>{k}</RNText>
        )}
      </Animated.View>
    </Pressable>
  )
}

/**
 * Web: the keyboard drives the keypad too (digits, '.', Backspace, Enter to continue), unless the
 * focus is in a text field.
 */
const useKeyboardEntry = (value: string, onChange: (v: string) => void, onSubmit?: () => void) => {
  const latest = useRef({ value, onChange, onSubmit })
  latest.current = { value, onChange, onSubmit }
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const { value: v, onChange: change, onSubmit: submit } = latest.current
      const key = /^[0-9]$/.test(e.key) ? e.key : e.key === '.' || e.key === ',' ? '.' : e.key === 'Backspace' ? '⌫' : null
      if (key) {
        e.preventDefault()
        change(applyKey(v, key))
      } else if (e.key === 'Enter' && submit) {
        e.preventDefault()
        submit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export const Keypad = ({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit?: () => void }) => {
  useKeyboardEntry(value, onChange, onSubmit)
  return (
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
}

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
