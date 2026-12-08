import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { forwardRef, type ComponentProps, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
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
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

import { colorFor, radius, useTheme } from '../theme/index.tsx'

// ---- Text ---------------------------------------------------------------------------------

const VARIANTS = {
  hero: { fontSize: 44, fontWeight: '800', letterSpacing: -1.5, fontVariant: ['tabular-nums'] },
  display: { fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  heading: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  subheading: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2 },
  body: { fontSize: 16, fontWeight: '400' },
  bodyStrong: { fontSize: 16, fontWeight: '600' },
  label: { fontSize: 14, fontWeight: '500' },
  caption: { fontSize: 12.5, fontWeight: '500' },
  overline: { fontSize: 11.5, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  number: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
} satisfies Record<string, TextStyle>

export type TextVariant = keyof typeof VARIANTS
export type Tone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'positive' | 'negative' | 'onAccent'

export const Text = ({ variant = 'body', tone = 'primary', style, ...rest }: TextProps & { variant?: TextVariant; tone?: Tone }) => {
  const t = useTheme()
  const color = {
    primary: t.text,
    secondary: t.textSecondary,
    tertiary: t.textTertiary,
    accent: t.scheme === 'light' ? '#4D7C0F' : t.accent,
    positive: t.positive,
    negative: t.negative,
    onAccent: t.accentText,
  }[tone]
  return <RNText {...rest} style={[VARIANTS[variant], { color }, style]} />
}

// ---- Pressables ---------------------------------------------------------------------------

/** Pressable with a springy scale + optional haptic tick. Used for everything tappable. */
export const Tap = ({
  children,
  style,
  scaleTo = 0.97,
  haptic = 'light',
  onPress,
  disabled,
  containerStyle,
  ...rest
}: Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>
  /** Style for the outer Pressable (use for flex sizing in rows). */
  containerStyle?: StyleProp<ViewStyle>
  scaleTo?: number
  haptic?: 'light' | 'medium' | 'none' | 'select'
  children: ReactNode
}) => {
  const scale = useSharedValue(1)
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Pressable
      {...rest}
      style={containerStyle}
      disabled={disabled}
      onPressIn={(e) => {
        scale.value = withSpring(scaleTo, { damping: 20, stiffness: 400 })
        rest.onPressIn?.(e)
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, { damping: 14, stiffness: 300 })
        rest.onPressOut?.(e)
      }}
      onPress={(e) => {
        if (haptic === 'light') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        else if (haptic === 'medium') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        else if (haptic === 'select') Haptics.selectionAsync()
        onPress?.(e)
      }}
    >
      <Animated.View style={[animated, style, disabled ? { opacity: 0.45 } : null]}>{children}</Animated.View>
    </Pressable>
  )
}

type ButtonProps = {
  title: string
  onPress?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'lg' | 'md' | 'sm'
  icon?: ComponentProps<typeof Ionicons>['name']
  loading?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}

export const Button = ({ title, onPress, variant = 'primary', size = 'lg', icon, loading, disabled, style, testID }: ButtonProps) => {
  const t = useTheme()
  const bg = { primary: t.accent, secondary: t.surface2, ghost: 'transparent', danger: t.negativeSoft }[variant]
  const fg = { primary: t.accentText, secondary: t.text, ghost: t.text, danger: t.negative }[variant]
  const height = { lg: 56, md: 46, sm: 36 }[size]
  return (
    <Tap
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || loading}
      haptic={variant === 'primary' ? 'medium' : 'light'}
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
          borderWidth: variant === 'secondary' ? 1 : 0,
          borderColor: t.border,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === 'sm' ? 16 : 19} color={fg} /> : null}
          <RNText style={{ color: fg, fontSize: size === 'sm' ? 14 : 16.5, fontWeight: '700', letterSpacing: -0.2 }}>{title}</RNText>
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
  tone?: 'surface' | 'accent' | 'clear'
  label: string
  testID?: string
}) => {
  const t = useTheme()
  const bg = tone === 'accent' ? t.accent : tone === 'surface' ? t.surface2 : 'transparent'
  const fg = tone === 'accent' ? t.accentText : t.text
  return (
    <Tap
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      scaleTo={0.9}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={size * 0.48} color={fg} />
    </Tap>
  )
}

// ---- Surfaces -------------------------------------------------------------------------------

export const Card = ({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) => {
  const t = useTheme()
  return (
    <View style={[{ backgroundColor: t.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, padding: padded ? 18 : 0 }, style]}>
      {children}
    </View>
  )
}

export const Divider = ({ inset = 0 }: { inset?: number }) => {
  const t = useTheme()
  return <View style={{ height: 1, backgroundColor: t.border, marginLeft: inset }} />
}

export const SectionHeader = ({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, marginBottom: 12 }}>
    <Text variant="overline" tone="tertiary">
      {title}
    </Text>
    {action ? (
      <Tap onPress={onAction} haptic="select">
        <Text variant="label" tone="accent">
          {action}
        </Text>
      </Tap>
    ) : null}
  </View>
)

// ---- Avatar ---------------------------------------------------------------------------------

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?'

export const Avatar = ({ name, size = 40, emoji, ring }: { name: string; size?: number; emoji?: string; ring?: boolean }) => {
  const t = useTheme()
  const bg = emoji ? t.surface2 : colorFor(name)
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: emoji ? size * 0.32 : size / 2,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: ring ? 2 : 0,
        borderColor: t.bg,
      }}
    >
      <RNText style={{ fontSize: emoji ? size * 0.5 : size * 0.38, fontWeight: '700', color: '#0A0A0B' }}>{emoji ?? initials(name)}</RNText>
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

// ---- Chips / segmented ----------------------------------------------------------------------

export const Chip = ({
  label,
  selected,
  onPress,
  icon,
  emoji,
  testID,
}: {
  label: string
  selected?: boolean
  onPress?: () => void
  icon?: ComponentProps<typeof Ionicons>['name']
  emoji?: string
  testID?: string
}) => {
  const t = useTheme()
  return (
    <Tap
      testID={testID}
      onPress={onPress}
      haptic="select"
      scaleTo={0.94}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        height: 36,
        borderRadius: radius.pill,
        backgroundColor: selected ? t.text : t.surface2,
        borderWidth: 1,
        borderColor: selected ? t.text : t.border,
      }}
    >
      {emoji ? <RNText style={{ fontSize: 15 }}>{emoji}</RNText> : null}
      {icon ? <Ionicons name={icon} size={15} color={selected ? t.bg : t.textSecondary} /> : null}
      <RNText style={{ color: selected ? t.bg : t.text, fontWeight: '600', fontSize: 14 }}>{label}</RNText>
    </Tap>
  )
}

export const Segmented = <T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) => {
  const t = useTheme()
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.surface2, borderRadius: radius.pill, padding: 4, borderWidth: 1, borderColor: t.border }}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityLabel={o.label}
            onPress={() => {
              Haptics.selectionAsync()
              onChange(o.value)
            }}
            style={{ flex: 1, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? t.surface3 : 'transparent' }}
          >
            <RNText style={{ color: active ? t.text : t.textSecondary, fontWeight: active ? '700' : '500', fontSize: 14 }}>{o.label}</RNText>
          </Pressable>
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
        keyboardAppearance={t.scheme}
        {...rest}
        style={[
          { height: 54, borderRadius: radius.md, backgroundColor: t.surface2, borderWidth: 1, borderColor: t.border, paddingHorizontal: 16, color: t.text, fontSize: 16.5 },
          style,
        ]}
      />
      {hint ? (
        <Text variant="caption" tone="tertiary">
          {hint}
        </Text>
      ) : null}
    </View>
  )
})

export const Toggle = ({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) => {
  const t = useTheme()
  return (
    <Switch
      value={value}
      onValueChange={(v) => {
        Haptics.selectionAsync()
        onChange(v)
      }}
      trackColor={{ true: t.accent, false: t.surface3 }}
      thumbColor="#fff"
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
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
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
    <Tap testID={testID} onPress={onPress} scaleTo={0.985} haptic="none" accessibilityRole="button" accessibilityLabel={title}>
      {body}
    </Tap>
  ) : (
    body
  )
}

export const IconBubble = ({ emoji, color, size = 42 }: { emoji: string; color?: string; size?: number }) => {
  const t = useTheme()
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.34, backgroundColor: color ? `${color}22` : t.surface2, alignItems: 'center', justifyContent: 'center' }}>
      <RNText style={{ fontSize: size * 0.46 }}>{emoji}</RNText>
    </View>
  )
}

export const Badge = ({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'positive' | 'negative' | 'accent' }) => {
  const t = useTheme()
  const bg = { neutral: t.surface2, positive: t.positiveSoft, negative: t.negativeSoft, accent: t.accentSoft }[tone]
  const fg = { neutral: t.textSecondary, positive: t.positive, negative: t.negative, accent: t.scheme === 'light' ? '#4D7C0F' : t.accent }[tone]
  return (
    <View style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: bg }}>
      <RNText style={{ color: fg, fontSize: 11.5, fontWeight: '700' }}>{label}</RNText>
    </View>
  )
}

export const Empty = ({ emoji, title, body, action }: { emoji: string; title: string; body?: string; action?: ReactNode }) => (
  <View style={{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24, gap: 10 }}>
    <RNText style={{ fontSize: 44 }}>{emoji}</RNText>
    <Text variant="subheading" style={{ textAlign: 'center' }}>
      {title}
    </Text>
    {body ? (
      <Text variant="label" tone="secondary" style={{ textAlign: 'center', lineHeight: 20 }}>
        {body}
      </Text>
    ) : null}
    {action ? <View style={{ marginTop: 8 }}>{action}</View> : null}
  </View>
)

/** Thin animated progress bar (budgets etc). */
export const Progress = ({ value, color, height = 8 }: { value: number; color?: string; height?: number }) => {
  const t = useTheme()
  const style = useAnimatedStyle(() => ({ width: withTiming(`${Math.min(100, Math.max(0, value * 100))}%`, { duration: 600 }) }))
  return (
    <View style={{ height, borderRadius: height, backgroundColor: t.surface3, overflow: 'hidden' }}>
      <Animated.View style={[{ height, borderRadius: height, backgroundColor: color ?? t.accent }, style]} />
    </View>
  )
}
