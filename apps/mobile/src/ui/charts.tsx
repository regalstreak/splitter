import { useEffect } from 'react'
import { View } from 'react-native'
import Animated, { useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withTiming, Easing } from 'react-native-reanimated'
import Svg, { Circle, G } from 'react-native-svg'

import { useTheme } from '../theme/index.tsx'
import { EASE_OUT } from './motion.ts'
import { Text } from './primitives.tsx'

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

export type Slice = { key: string; value: number; color: string }

const Arc = ({ r, stroke, color, start, length, circumference, delay }: { r: number; stroke: number; color: string; start: number; length: number; circumference: number; delay: number }) => {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.value = 0
    progress.value = withDelay(delay, withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }))
  }, [length, start, delay, progress])
  const props = useAnimatedProps(() => {
    const visible = Math.max(0, length * progress.value - 2)
    return { strokeDasharray: [visible, circumference] as unknown as string, strokeDashoffset: -start * progress.value }
  })
  return <AnimatedCircle cx={0} cy={0} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" animatedProps={props} />
}

/** Animated donut chart. Slices draw in sequence on mount / data change. */
export const Donut = ({ slices, size = 200, stroke = 18, center }: { slices: Slice[]; size?: number; stroke?: number; center?: React.ReactNode }) => {
  const t = useTheme()
  const r = (size - stroke) / 2
  const circumference = 2 * Math.PI * r
  const total = slices.reduce((s, x) => s + x.value, 0)
  let offset = 0
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <G x={size / 2} y={size / 2} rotation={-90}>
          <Circle cx={0} cy={0} r={r} stroke={t.surface2} strokeWidth={stroke} fill="none" />
          {total > 0 &&
            slices.map((s, i) => {
              const length = (s.value / total) * circumference
              const arc = <Arc key={s.key} r={r} stroke={stroke} color={s.color} start={offset} length={length} circumference={circumference} delay={i * 60} />
              offset += length
              return arc
            })}
        </G>
      </Svg>
      {center}
    </View>
  )
}

const Bar = ({ ratio, color, delay, height }: { ratio: number; color: string; delay: number; height: number }) => {
  const h = useSharedValue(0)
  useEffect(() => {
    h.value = withDelay(delay, withTiming(Math.max(ratio > 0 ? 3 : 2, ratio * height), { duration: 650, easing: EASE_OUT }))
  }, [ratio, delay, height, h])
  const style = useAnimatedStyle(() => ({ height: h.value }))
  return <Animated.View style={[{ width: '100%', borderRadius: 2, backgroundColor: color }, style]} />
}

/** Simple animated vertical bars (daily spend). */
export const Bars = ({ values, height = 90, highlight, labels }: { values: number[]; height?: number; highlight?: number; labels?: string[] }) => {
  const t = useTheme()
  const max = Math.max(1, ...values)
  return (
    <View>
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
        {values.map((v, i) => (
          <View key={i} style={{ flex: 1, height, justifyContent: 'flex-end' }}>
            <Bar ratio={v / max} color={i === highlight ? '#FFFFFF' : v > 0 ? t.accent : t.surface2} delay={i * 12} height={height} />
          </View>
        ))}
      </View>
      {labels ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
          {labels.map((l, i) => (
            <Text key={i} variant="caption" tone="tertiary">
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  )
}
