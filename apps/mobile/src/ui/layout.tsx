import { Ionicons } from '@expo/vector-icons'
import { formatMoney, type FormatOptions } from '@splitter/core'
import { router } from 'expo-router'
import { useEffect, type ReactNode } from 'react'
import { Platform, ScrollView, View, type ScrollViewProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import Animated, { FadeInUp, FadeOutUp, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { create } from 'zustand'

import { usePrefs } from '../lib/prefs.ts'
import { radius, useTheme } from '../theme/index.tsx'
import { IconButton, Text, type TextVariant } from './primitives.tsx'

// ---- Screen ---------------------------------------------------------------------------------

/** Scrollable screen with safe-area padding and room for the floating tab bar. */
export const Screen = ({
  children,
  scroll = true,
  tabBar = false,
  padded = true,
  header,
  contentStyle,
  ...rest
}: ScrollViewProps & { children: ReactNode; scroll?: boolean; tabBar?: boolean; padded?: boolean; header?: ReactNode; contentStyle?: StyleProp<ViewStyle> }) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const bottom = (tabBar ? 110 : 32) + insets.bottom
  if (!scroll) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: header ? 0 : insets.top }}>
        {header}
        <View style={[{ flex: 1, paddingHorizontal: padded ? 20 : 0 }, contentStyle]}>{children}</View>
      </View>
    )
  }
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {header}
      <ScrollView
        {...rest}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={[{ paddingTop: header ? 8 : insets.top + 8, paddingBottom: bottom, paddingHorizontal: padded ? 20 : 0 }, contentStyle]}
      >
        {children}
      </ScrollView>
    </View>
  )
}

/** Compact header for pushed screens / modals. */
export const Header = ({ title, right, onBack, modal }: { title?: string; right?: ReactNode; onBack?: () => void; modal?: boolean }) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        // iOS modals are page sheets (below the status bar); Android modals are full-screen
        paddingTop: modal && Platform.OS === 'ios' ? 14 : insets.top + 4,
        paddingHorizontal: 16,
        paddingBottom: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: t.bg,
      }}
    >
      <IconButton
        icon={modal ? 'close' : 'chevron-back'}
        label={modal ? 'Close' : 'Back'}
        testID="header-back"
        onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
      />
      <Text variant="subheading" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>
        {title ?? ''}
      </Text>
      <View style={{ minWidth: 40, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}

// ---- Money ----------------------------------------------------------------------------------

export const Money = ({
  amount,
  currency = 'INR',
  variant = 'number',
  tone,
  colored,
  style,
  ...opts
}: FormatOptions & { amount: number; currency?: string; variant?: TextVariant; tone?: 'primary' | 'secondary' | 'tertiary'; colored?: boolean; style?: StyleProp<TextStyle> }) => {
  const hidden = usePrefs((s) => s.hideAmounts)
  const resolvedTone = colored ? (amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'tertiary') : (tone ?? 'primary')
  const text = hidden ? '••••' : formatMoney(colored ? Math.abs(amount) : amount, currency, opts)
  return (
    <Text variant={variant} tone={resolvedTone} style={[{ fontVariant: ['tabular-nums'] }, style]}>
      {text}
    </Text>
  )
}

/** "you owe ₹200" / "owes you ₹400" / "settled up" */
export const BalanceLabel = ({ amount, currency = 'INR', size = 'label' }: { amount: number; currency?: string; size?: TextVariant }) => {
  const hidden = usePrefs((s) => s.hideAmounts)
  if (amount === 0)
    return (
      <Text variant={size} tone="tertiary">
        settled up
      </Text>
    )
  const money = hidden ? '••••' : formatMoney(Math.abs(amount), currency)
  return (
    <Text variant={size} tone={amount > 0 ? 'positive' : 'negative'} style={{ fontVariant: ['tabular-nums'] }}>
      {amount > 0 ? `owes you ${money}` : `you owe ${money}`}
    </Text>
  )
}

// ---- Toast ----------------------------------------------------------------------------------

type ToastState = { message: string | null; icon: 'checkmark-circle' | 'alert-circle' | 'information-circle'; key: number; show: (message: string, icon?: ToastState['icon']) => void }

export const useToast = create<ToastState>((set) => ({
  message: null,
  icon: 'checkmark-circle',
  key: 0,
  show: (message, icon = 'checkmark-circle') => set((s) => ({ message, icon, key: s.key + 1 })),
}))

export const toast = (message: string, icon?: ToastState['icon']) => useToast.getState().show(message, icon)

export const ToastHost = () => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const { message, icon, key } = useToast()
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => useToast.setState({ message: null }), 2600)
    return () => clearTimeout(timer)
  }, [key, message])
  if (!message) return null
  return (
    <Animated.View
      key={key}
      entering={FadeInUp.springify().damping(18)}
      exiting={FadeOutUp.duration(200)}
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: insets.top + 8,
        left: 20,
        right: 20,
        alignItems: 'center',
        zIndex: 1000,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 18,
          paddingVertical: 13,
          borderRadius: radius.pill,
          backgroundColor: t.scheme === 'dark' ? '#F5F5F7' : '#0B0B0F',
          shadowColor: '#000',
          shadowOpacity: 0.3,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        <Ionicons name={icon} size={20} color={icon === 'alert-circle' ? '#FB7185' : '#65A30D'} />
        <Text variant="label" style={{ color: t.scheme === 'dark' ? '#0B0B0F' : '#F5F5F7', fontWeight: '600' }}>
          {message}
        </Text>
      </View>
    </Animated.View>
  )
}

// ---- misc -----------------------------------------------------------------------------------

/** Number that springs up from 0 when it first appears (hero balances). */
export const usePop = () => {
  const s = useSharedValue(0.92)
  useEffect(() => {
    s.value = withSpring(1, { damping: 12, stiffness: 180 })
  }, [s])
  return useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }))
}
