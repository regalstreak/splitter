import { Ionicons } from '@expo/vector-icons'
import { formatMoney, type FormatOptions } from '@splitter/core'
import { router } from 'expo-router'
import { isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Platform, View, type ScrollViewProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import Animated, { FadeOut, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { create } from 'zustand'

import { usePrefs } from '../lib/prefs.ts'
import { fonts, KeyScope, radius, useTheme, type KeyName } from '../theme/index.tsx'
import { Field, type FieldKind } from './art.tsx'
import { EASE_COUNT, rise } from './motion.ts'
import { IconButton, Text, type TextVariant } from './primitives.tsx'

// ---- Screen ---------------------------------------------------------------------------------

const headerHeightGuess = (header: ReactNode, top: number) => {
  const modal = isValidElement(header) && (header.props as { modal?: boolean }).modal
  return (modal && Platform.OS === 'ios' ? 14 : top + 4) + 40 + 10
}

type ScreenProps = ScrollViewProps & {
  children: ReactNode
  scroll?: boolean
  tabBar?: boolean
  padded?: boolean
  header?: ReactNode
  contentStyle?: StyleProp<ViewStyle>
  /** key colour for this screen */
  tone?: KeyName
  /** background art in the top band */
  art?: FieldKind
  artHeight?: number
}

/**
 * Scrollable screen. The header floats over the content (so the art can run under it) and its
 * ground fades in once content scrolls beneath it.
 */
export const Screen = ({ tone, ...props }: ScreenProps) => (tone ? <KeyScope k={tone}><ScreenInner {...props} /></KeyScope> : <ScreenInner {...props} />)

const ScreenInner = ({ children, scroll = true, tabBar = false, padded = true, header, contentStyle, art, artHeight = 340, ...rest }: Omit<ScreenProps, 'tone'>) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const [headerH, setHeaderH] = useState(() => (header ? headerHeightGuess(header, insets.top) : insets.top))
  const y = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y
  })
  const barStyle = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [0, 48], [0, 1], 'clamp') }))
  const bottom = (tabBar ? 120 : 36) + insets.bottom
  const pad = padded ? 20 : 0

  if (!scroll) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        {art ? <Field kind={art} height={artHeight} /> : null}
        <View style={{ paddingTop: header ? 0 : insets.top }}>{header}</View>
        <View style={[{ flex: 1, paddingHorizontal: pad }, contentStyle]}>{children}</View>
      </View>
    )
  }

  const top = headerH + 8
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Animated.ScrollView
        {...rest}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={[{ paddingTop: top, paddingBottom: bottom, paddingHorizontal: pad }, contentStyle]}
      >
        {art ? <Field kind={art} height={artHeight} style={{ top: -top, left: -pad, right: -pad }} /> : null}
        {children}
      </Animated.ScrollView>
      {/* status bar / header ground, fades in under scrolled content */}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: headerH, backgroundColor: t.bg }, barStyle]} />
      {header ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0 }} onLayout={(e) => setHeaderH(Math.round(e.nativeEvent.layout.height))}>
          {header}
        </View>
      ) : null}
    </View>
  )
}

/** Floating header for pushed screens / modals: back on a scrim disc, title in the display face. */
export const Header = ({ title, right, onBack, modal }: { title?: string; right?: ReactNode; onBack?: () => void; modal?: boolean }) => {
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        // iOS modals are page sheets (below the status bar); Android modals are full-screen
        paddingTop: modal && Platform.OS === 'ios' ? 14 : insets.top + 4,
        paddingHorizontal: 16,
        paddingBottom: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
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

/** Big screen title for tab roots: wide black type in the key colour, left-aligned. */
export const PageTitle = ({ children, right }: { children: string; right?: ReactNode }) => (
  <Animated.View entering={rise(0, 24)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 8, minHeight: 44 }}>
    <Text variant="display" tone="accent">
      {children}
    </Text>
    {right ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{right}</View> : null}
  </Animated.View>
)

// ---- Money ----------------------------------------------------------------------------------

/** Counts up once from 0 (ease-count) for hero figures. */
const useCount = (target: number, enabled: boolean, duration = 1100) => {
  const [v, setV] = useState(enabled ? 0 : target)
  const from = useRef(enabled ? 0 : target)
  useEffect(() => {
    if (!enabled) return setV(target)
    const start = Date.now()
    const a = from.current
    let raf = 0
    const step = () => {
      const p = Math.min(1, (Date.now() - start) / duration)
      setV(Math.round(a + (target - a) * EASE_COUNT.factory()(p)))
      if (p < 1) raf = requestAnimationFrame(step)
      else from.current = target
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, enabled, duration])
  return v
}

export const Money = ({
  amount,
  currency = 'INR',
  variant = 'number',
  tone,
  colored,
  count,
  style,
  ...opts
}: FormatOptions & {
  amount: number
  currency?: string
  variant?: TextVariant
  tone?: 'primary' | 'secondary' | 'tertiary' | 'accent'
  colored?: boolean
  /** count up from 0 on mount (hero numbers only) */
  count?: boolean
  style?: StyleProp<TextStyle>
}) => {
  const hidden = usePrefs((s) => s.hideAmounts)
  const shown = useCount(amount, Boolean(count) && !hidden)
  const resolvedTone = colored ? (amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'tertiary') : (tone ?? 'primary')
  const value = colored ? Math.abs(shown) : shown
  const text = hidden ? '••••' : formatMoney(value, currency, opts)
  // Big figures: paise ride small and high, so the rupees read first.
  const big = variant === 'hero' || variant === 'stat' || variant === 'display'
  const dot = text.lastIndexOf('.')
  if (big && dot > 0 && !hidden) {
    const size = variant === 'hero' ? 28 : variant === 'stat' ? 20 : 16
    return (
      <Text variant={variant} tone={resolvedTone} style={[{ fontVariant: ['tabular-nums'] }, style]}>
        {text.slice(0, dot)}
        <Text variant={variant} tone={resolvedTone} style={[style, { fontSize: size, lineHeight: size + 4, letterSpacing: 0 }]}>
          {text.slice(dot)}
        </Text>
      </Text>
    )
  }
  return (
    <Text variant={variant} tone={resolvedTone} style={[{ fontVariant: ['tabular-nums'] }, style]}>
      {text}
    </Text>
  )
}

/** "owes you ₹400" in the key / "you owe ₹200" in white / "settled up". */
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
    <Text variant={size} tone={amount > 0 ? 'accent' : 'primary'} style={{ fontVariant: ['tabular-nums'] }}>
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

/** White pill (chrome is white). Rises in, holds, fades. */
export const ToastHost = () => {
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
      entering={rise(0, -16)}
      exiting={FadeOut.duration(180)}
      pointerEvents="none"
      style={{ position: 'absolute', top: insets.top + 8, left: 20, right: 20, alignItems: 'center', zIndex: 1000 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, height: 46, borderRadius: radius.pill, backgroundColor: '#FFFFFF' }}>
        <Ionicons name={icon} size={18} color="#1C1C1C" />
        <Text variant="label" numberOfLines={2} style={{ color: '#1C1C1C', fontFamily: fonts.textBold }}>
          {message}
        </Text>
      </View>
    </Animated.View>
  )
}
