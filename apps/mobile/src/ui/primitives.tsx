import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { forwardRef, useState, type ComponentProps, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text as RNText,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'

import { fonts, radius, useTheme } from '../theme/index.tsx'
import { EASE_OUT } from './motion.ts'

// ---- Text ---------------------------------------------------------------------------------
//
// Display (wide, black) for headlines, numbers, names and chips. Display light for eyebrows.
// Text face for body, hints and data in rows. Sentence case everywhere — no all-caps labels.

const VARIANTS = {
  hero: { fontFamily: fonts.hero, fontSize: 60, lineHeight: 66, letterSpacing: -1.8 },
  stat: { fontFamily: fonts.hero, fontSize: 40, lineHeight: 46, letterSpacing: -1 },
  display: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  title: { fontFamily: fonts.display, fontSize: 24, lineHeight: 29, letterSpacing: -0.24 },
  heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24, letterSpacing: -0.2 },
  subheading: { fontFamily: fonts.display, fontSize: 16, lineHeight: 20, letterSpacing: -0.1 },
  eyebrow: { fontFamily: fonts.displayLight, fontSize: 15, lineHeight: 20, letterSpacing: 0.5 },
  /** @deprecated alias of eyebrow (no more all-caps) */
  overline: { fontFamily: fonts.displayLight, fontSize: 15, lineHeight: 20, letterSpacing: 0.5 },
  body: { fontFamily: fonts.text, fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.textBold, fontSize: 16, lineHeight: 21 },
  label: { fontFamily: fonts.textMedium, fontSize: 14, lineHeight: 19 },
  caption: { fontFamily: fonts.text, fontSize: 13, lineHeight: 17 },
  number: { fontFamily: fonts.textBold, fontSize: 16, lineHeight: 21, fontVariant: ['tabular-nums'] },
  button: { fontFamily: fonts.textBold, fontSize: 16, lineHeight: 20 },
} satisfies Record<string, TextStyle>

export type TextVariant = keyof typeof VARIANTS
export type Tone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'positive' | 'negative' | 'onAccent'

/** Custom faces carry their own weight; map any stray fontWeight to the right face instead. */
const weightFace = (style: TextStyle, base: TextStyle): TextStyle => {
  const w = style.fontWeight
  if (w === undefined || style.fontFamily) return {}
  const isText = typeof base.fontFamily === 'string' && base.fontFamily.startsWith('SplitterText')
  if (!isText) return { fontWeight: undefined }
  const n = w === 'bold' ? 700 : w === 'normal' ? 400 : Number(w)
  return { fontWeight: undefined, fontFamily: n >= 700 ? fonts.textBold : n >= 600 ? fonts.textSemi : n >= 500 ? fonts.textMedium : fonts.text }
}

export const Text = ({ variant = 'body', tone = 'primary', style, ...rest }: TextProps & { variant?: TextVariant; tone?: Tone }) => {
  const t = useTheme()
  const color = {
    primary: t.text,
    secondary: t.textSecondary,
    tertiary: t.textTertiary,
    accent: t.accent,
    positive: t.positive,
    negative: t.negative,
    onAccent: t.accentText,
  }[tone]
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle
  const base = VARIANTS[variant] as TextStyle
  return <RNText {...rest} style={[base, { color }, flat, weightFace(flat, base)]} />
}

// ---- Pressables ---------------------------------------------------------------------------

/** Web hover wash: a whisper of the ink over whatever the control already is. */
export const hoverWash = (scheme: 'dark' | 'light') => (scheme === 'light' ? 'rgba(13,17,26,0.055)' : 'rgba(255,255,255,0.09)')

/**
 * Pressable that dips (no spring, no overshoot) with an optional haptic tick.
 *
 * On the web it also gets a pointer cursor and — where `hoverFill` is passed — a hover wash that
 * sits under the content, so rows and buttons answer the mouse like a real desktop app.
 */
export const Tap = ({
  children,
  style,
  scaleTo = 0.97,
  haptic = 'light',
  onPress,
  disabled,
  containerStyle,
  hoverFill,
  hoverRadius = radius.md,
  hoverInset = 0,
  ...rest
}: Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>
  /** Style for the outer Pressable (use for flex sizing in rows). */
  containerStyle?: StyleProp<ViewStyle>
  scaleTo?: number
  haptic?: 'light' | 'medium' | 'none' | 'select'
  /** web: a wash behind the content while the pointer is over the control */
  hoverFill?: string
  /** web: corner radius of that wash (match the control's own radius) */
  hoverRadius?: number
  /** web: how far the wash extends left and right past the control (for edge-to-edge rows) */
  hoverInset?: number
  children: ReactNode
}) => {
  const p = useSharedValue(0)
  const [hovered, setHovered] = useState(false)
  const web = Platform.OS === 'web'
  const animated = useAnimatedStyle(() => ({ opacity: 1 - p.value * 0.18, transform: [{ scale: 1 - p.value * (1 - scaleTo) }] }))
  return (
    <Pressable
      {...rest}
      style={[containerStyle, web ? { cursor: disabled ? 'auto' : 'pointer' } : null]}
      disabled={disabled}
      onHoverIn={(e) => {
        if (web) setHovered(true)
        rest.onHoverIn?.(e)
      }}
      onHoverOut={(e) => {
        if (web) setHovered(false)
        rest.onHoverOut?.(e)
      }}
      onPressIn={(e) => {
        p.value = withTiming(1, { duration: 90 })
        rest.onPressIn?.(e)
      }}
      onPressOut={(e) => {
        p.value = withTiming(0, { duration: 250, easing: EASE_OUT })
        rest.onPressOut?.(e)
      }}
      onPress={(e) => {
        if (haptic === 'light') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        else if (haptic === 'medium') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        else if (haptic === 'select') Haptics.selectionAsync()
        onPress?.(e)
      }}
    >
      <Animated.View style={[animated, style, disabled ? { opacity: 0.4 } : null]}>
        {web && hovered && hoverFill ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: -hoverInset, right: -hoverInset, backgroundColor: hoverFill, borderRadius: hoverRadius }} /> : null}
        {children}
      </Animated.View>
    </Pressable>
  )
}

type ButtonProps = {
  title: string
  onPress?: () => void
  /** primary = key fill · white = chrome · secondary = quiet surface · ghost · danger */
  variant?: 'primary' | 'white' | 'secondary' | 'ghost' | 'danger'
  size?: 'lg' | 'md' | 'sm'
  icon?: ComponentProps<typeof Ionicons>['name']
  loading?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}

export const Button = ({ title, onPress, variant = 'primary', size = 'lg', icon, loading, disabled, style, testID }: ButtonProps) => {
  const t = useTheme()
  const bg = { primary: t.accent, white: t.ink, secondary: t.surface2, ghost: 'transparent', danger: t.surface2 }[variant]
  const fg = { primary: t.accentText, white: t.onInk, secondary: t.text, ghost: t.text, danger: t.danger }[variant]
  const height = { lg: 54, md: 44, sm: 34 }[size]
  return (
    <Tap
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || loading}
      haptic={variant === 'primary' ? 'medium' : 'light'}
      hoverFill={hoverWash(t.scheme)}
      hoverRadius={radius.pill}
      style={[
        {
          height,
          borderRadius: radius.pill,
          backgroundColor: bg,
          paddingHorizontal: size === 'sm' ? 14 : 22,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === 'sm' ? 15 : 18} color={fg} /> : null}
          <RNText style={{ color: fg, fontFamily: fonts.textBold, fontSize: size === 'sm' ? 14 : 16 }}>{title}</RNText>
        </>
      )}
    </Tap>
  )
}

export const IconButton = ({
  icon,
  onPress,
  size = 40,
  tone = 'surface',
  label,
  testID,
}: {
  icon: ComponentProps<typeof Ionicons>['name']
  onPress?: () => void
  size?: number
  tone?: 'surface' | 'solid' | 'accent' | 'clear' | 'white'
  label: string
  testID?: string
}) => {
  const t = useTheme()
  const bg = { accent: t.accent, surface: t.scrim, solid: t.surface2, clear: 'transparent', white: t.ink }[tone]
  const fg = tone === 'accent' ? t.accentText : tone === 'white' ? t.onInk : t.text
  return (
    <Tap
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      scaleTo={0.92}
      hoverFill={tone === 'clear' ? undefined : hoverWash(t.scheme)}
      hoverRadius={size / 2}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={size * 0.5} color={fg} />
    </Tap>
  )
}

// ---- Surfaces -------------------------------------------------------------------------------

/** Flat surface. No stroke, no shadow. Prefer plain rows on ground; use cards sparingly. */
export const Card = ({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) => {
  const t = useTheme()
  return <View style={[{ backgroundColor: t.surface, borderRadius: radius.lg, padding: padded ? 18 : 0 }, style]}>{children}</View>
}

export const Divider = ({ inset = 0 }: { inset?: number }) => {
  const t = useTheme()
  return <View style={{ height: StyleSheet.hairlineWidth * 2, backgroundColor: t.border, marginLeft: inset }} />
}

/** Light eyebrow in the screen's key colour. Sentence case. */
export const SectionHeader = ({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) => (
  <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 36, marginBottom: 10 }}>
    <Text variant="eyebrow" tone="accent">
      {title}
    </Text>
    {action ? (
      <Tap onPress={onAction} haptic="select" accessibilityRole="button" accessibilityLabel={action}>
        <Text variant="label" style={{ fontFamily: fonts.textBold }}>
          {action}
        </Text>
      </Tap>
    ) : null}
  </View>
)

// ---- Avatar / tiles -------------------------------------------------------------------------

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?'

/** Person: a quiet disc with initials. People are white; the key belongs to the page. */
export const Avatar = ({ name, size = 40, ring, active }: { name: string; size?: number; ring?: boolean; active?: boolean }) => {
  const t = useTheme()
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: active ? t.accent : t.surface3,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: ring ? 2 : 0,
        borderColor: t.bg,
      }}
    >
      <RNText style={{ fontFamily: fonts.display, fontSize: size * 0.34, color: active ? t.accentText : t.text }}>{initials(name)}</RNText>
    </View>
  )
}

export const AvatarStack = ({ names, size = 28, max = 4 }: { names: string[]; size?: number; max?: number }) => (
  <View style={{ flexDirection: 'row' }}>
    {names.slice(0, max).map((n, i) => (
      <View key={`${n}-${i}`} style={{ marginLeft: i === 0 ? 0 : -size * 0.3 }}>
        <Avatar name={n} size={size} ring />
      </View>
    ))}
  </View>
)

/** Square leading tile for rows: merchant initial or an icon. Replaces emoji bubbles. */
export const Tile = ({ label, icon, size = 44, tone = 'plain' }: { label?: string; icon?: ComponentProps<typeof Ionicons>['name']; size?: number; tone?: 'plain' | 'accent' }) => {
  const t = useTheme()
  const fg = tone === 'accent' ? t.accentText : t.text
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.27),
        backgroundColor: tone === 'accent' ? t.accent : t.surface2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {icon ? (
        <Ionicons name={icon} size={size * 0.44} color={fg} />
      ) : (
        <RNText style={{ fontFamily: fonts.display, fontSize: size * 0.4, color: fg }}>{(label?.trim()[0] ?? '·').toUpperCase()}</RNText>
      )}
    </View>
  )
}

// ---- Chips / segmented ----------------------------------------------------------------------

export const Chip = ({
  label,
  selected,
  onPress,
  icon,
  testID,
}: {
  label: string
  selected?: boolean
  onPress?: () => void
  icon?: ComponentProps<typeof Ionicons>['name']
  testID?: string
}) => {
  const t = useTheme()
  const fg = selected ? t.accentText : t.text
  return (
    <Tap
      // Remount on toggle: Reanimated can keep the pre-press background on an animated view,
      // which left the chip looking unselected after a tap.
      key={selected ? 'on' : 'off'}
      testID={testID}
      onPress={onPress}
      haptic="select"
      scaleTo={0.95}
      hoverFill={hoverWash(t.scheme)}
      hoverRadius={radius.pill}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        height: 34,
        borderRadius: radius.pill,
        backgroundColor: selected ? t.accent : t.surface2,
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={fg} /> : null}
      <RNText style={{ color: fg, fontFamily: fonts.display, fontSize: 13 }}>{label}</RNText>
    </Tap>
  )
}

/** Row of pills; the active one takes the key. */
export const Segmented = <T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) => {
  const t = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <Tap
            key={`${o.value}:${active}`}
            accessibilityRole="button"
            accessibilityLabel={o.label}
            accessibilityState={{ selected: active }}
            haptic="select"
            scaleTo={0.96}
            hoverFill={active ? undefined : hoverWash(t.scheme)}
            hoverRadius={radius.pill}
            onPress={() => onChange(o.value)}
            style={{ paddingHorizontal: 16, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? t.accent : t.surface2 }}
          >
            <RNText style={{ color: active ? t.accentText : t.text, fontFamily: fonts.display, fontSize: 13 }}>{o.label}</RNText>
          </Tap>
        )
      })}
    </View>
  )
}

// ---- Inputs ---------------------------------------------------------------------------------

export const Input = forwardRef<TextInput, TextInputProps & { label?: string; hint?: string }>(({ label, hint, style, ...rest }, ref) => {
  const t = useTheme()
  return (
    <View style={{ gap: 8 }}>
      {label ? (
        <Text variant="label" tone="secondary">
          {label}
        </Text>
      ) : null}
      <TextInput
        ref={ref}
        placeholderTextColor={t.textTertiary}
        selectionColor={t.accent}
        cursorColor={t.accent}
        keyboardAppearance={t.scheme}
        {...rest}
        style={[{ height: 54, borderRadius: radius.md, backgroundColor: t.surface, paddingHorizontal: 16, color: t.text, fontSize: 16, fontFamily: fonts.textMedium }, style]}
      />
      {hint ? (
        <Text variant="caption" tone="tertiary">
          {hint}
        </Text>
      ) : null}
    </View>
  )
})

export const Toggle = ({ value, onChange, testID }: { value: boolean; onChange: (v: boolean) => void; testID?: string }) => {
  const t = useTheme()
  return (
    <Switch
      testID={testID}
      value={value}
      onValueChange={(v) => {
        Haptics.selectionAsync()
        onChange(v)
      }}
      trackColor={{ true: t.accent, false: t.surface3 }}
      thumbColor="#FFFFFF"
      // react-native-web paints the "on" thumb with its own teal unless told otherwise
      {...(Platform.OS === 'web' ? { activeThumbColor: '#FFFFFF' } : {})}
      ios_backgroundColor={t.surface3}
    />
  )
}

// ---- Rows -----------------------------------------------------------------------------------

export const Row = ({
  left,
  title,
  subtitle,
  right,
  onPress,
  testID,
}: {
  left?: ReactNode
  title: string
  subtitle?: string
  right?: ReactNode
  onPress?: () => void
  testID?: string
}) => {
  const t = useTheme()
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 }}>
      {left}
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  )
  return onPress ? (
    <Tap testID={testID} onPress={onPress} scaleTo={0.99} haptic="none" hoverFill={hoverWash(t.scheme)} hoverRadius={radius.md} hoverInset={12} accessibilityRole="button" accessibilityLabel={title}>
      {body}
    </Tap>
  ) : (
    body
  )
}

export const Badge = ({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'positive' | 'negative' | 'accent' }) => {
  const t = useTheme()
  const bg = tone === 'accent' ? t.accent : t.surface2
  const fg = tone === 'accent' ? t.accentText : tone === 'positive' ? t.accent : t.textSecondary
  return (
    <View style={{ paddingHorizontal: 9, height: 22, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: bg }}>
      <RNText style={{ color: fg, fontSize: 11.5, fontFamily: fonts.textBold }}>{label}</RNText>
    </View>
  )
}

/** Empty state: a short line in the display face, one sentence of help, one action. No emoji. */
export const Empty = ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => (
  <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24, gap: 10 }}>
    <Text variant="heading" tone="accent" style={{ textAlign: 'center' }}>
      {title}
    </Text>
    {body ? (
      <Text variant="body" tone="secondary" style={{ textAlign: 'center', maxWidth: 300 }}>
        {body}
      </Text>
    ) : null}
    {action ? <View style={{ marginTop: 10 }}>{action}</View> : null}
  </View>
)

/** Thin progress line (budgets). Linear fill, round caps — like a story timer. */
export const Progress = ({ value, color, height = 4 }: { value: number; color?: string; height?: number }) => {
  const t = useTheme()
  const style = useAnimatedStyle(() => ({ width: withTiming(`${Math.min(100, Math.max(0, value * 100))}%`, { duration: 650, easing: EASE_OUT }) }))
  return (
    <View style={{ height, borderRadius: height, backgroundColor: t.track, overflow: 'hidden' }}>
      <Animated.View style={[{ height, borderRadius: height, backgroundColor: color ?? t.accent }, style]} />
    </View>
  )
}
