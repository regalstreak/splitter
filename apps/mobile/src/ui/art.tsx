import { LinearGradient } from 'expo-linear-gradient'
import { useEffect, useMemo, useState } from 'react'
import { Image, StyleSheet, Text as RNText, useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'

import { KEYS, fonts, keyFor, motion, useTheme, type KeySpec } from '../theme/index.tsx'

const GRAIN = require('../../assets/grain.png')
const TILE = 160

/** Monochrome grain laid over the art. Tiled by hand: `resizeMode="repeat"` is unreliable on iOS. */
const Grain = ({ width, height, opacity }: { width: number; height: number; opacity: number }) => {
  const cols = Math.ceil(width / TILE)
  const rows = Math.ceil(height / TILE)
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity, overflow: 'hidden' }]}>
      {Array.from({ length: rows * cols }, (_, i) => (
        <Image key={i} source={GRAIN} style={{ position: 'absolute', width: TILE, height: TILE, left: (i % cols) * TILE, top: Math.floor(i / cols) * TILE }} />
      ))}
    </View>
  )
}

export type FieldKind = 'aurora' | 'corner' | 'glow'

type Blob = { x: number; y: number; rx: number; ry: number; c: number; o: number; dx: number; dy: number; clock: 0 | 1 }

/** Blob layouts, in fractions of the field. `c` indexes the key's aurora colours. */
const LAYOUTS: Record<'aurora' | 'corner', Blob[]> = {
  aurora: [
    { x: 0.5, y: -0.05, rx: 1.0, ry: 0.85, c: 0, o: 1, dx: 0, dy: 12, clock: 0 },
    { x: 0.1, y: 0.18, rx: 0.65, ry: 0.55, c: 1, o: 0.95, dx: 30, dy: 10, clock: 1 },
    { x: 0.9, y: 0.08, rx: 0.6, ry: 0.6, c: 2, o: 0.9, dx: -26, dy: 14, clock: 0 },
    { x: 0.45, y: 0.3, rx: 0.45, ry: 0.34, c: 3, o: 0.75, dx: 36, dy: -10, clock: 1 },
    { x: 0.7, y: 0.02, rx: 0.32, ry: 0.28, c: 4, o: 0.8, dx: -20, dy: 10, clock: 0 },
  ],
  corner: [
    { x: 0.95, y: -0.15, rx: 0.85, ry: 0.8, c: 0, o: 0.95, dx: -10, dy: 8, clock: 0 },
    { x: 0.72, y: 0.02, rx: 0.5, ry: 0.45, c: 1, o: 0.85, dx: 22, dy: 10, clock: 1 },
    { x: 1.0, y: 0.18, rx: 0.38, ry: 0.34, c: 2, o: 0.8, dx: -18, dy: -6, clock: 0 },
    { x: 0.86, y: -0.06, rx: 0.24, ry: 0.22, c: 4, o: 0.7, dx: 14, dy: 8, clock: 1 },
  ],
}

/** One soft colour blob: a radial gradient that fades to nothing, drifting on its clock. */
const AuroraBlob = ({ b, i, width, height, colors, clocks }: { b: Blob; i: number; width: number; height: number; colors: KeySpec['aurora']; clocks: [SharedValue<number>, SharedValue<number>] }) => {
  const clock = clocks[b.clock]
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: (clock.value - 0.5) * b.dx }, { translateY: (clock.value - 0.5) * b.dy }] }))
  const color = colors[b.c]!
  const id = `a${i}`
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={id} cx={b.x * width} cy={b.y * height} rx={b.rx * width} ry={b.ry * height} gradientUnits="userSpaceOnUse">
            <Stop offset={0} stopColor={color} stopOpacity={b.o} />
            <Stop offset={0.45} stopColor={color} stopOpacity={b.o * 0.55} />
            <Stop offset={1} stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  )
}

/**
 * Background art for the top band of a screen: a soft aurora of overlapping colour blobs that
 * drift slowly on two clocks, under grain. Colour lives here, at the edge; text sits on ground
 * below it. It never reacts to touch.
 */
export const Field = ({ kind = 'aurora', height = 340, style }: { kind?: FieldKind; height?: number; style?: StyleProp<ViewStyle> }) => {
  const t = useTheme()
  const { width: windowWidth } = useWindowDimensions()
  const [measured, setMeasured] = useState(0)
  const a = useSharedValue(0)
  const b = useSharedValue(0)
  useEffect(() => {
    a.value = withRepeat(withTiming(1, { duration: motion.loopField, easing: Easing.inOut(Easing.sin) }), -1, true)
    b.value = withRepeat(withTiming(1, { duration: motion.loopField * 1.37, easing: Easing.inOut(Easing.sin) }), -1, true)
  }, [a, b])

  const width = measured || windowWidth
  const onLayout = (e: LayoutChangeEvent) => setMeasured(Math.round(e.nativeEvent.layout.width))

  if (kind === 'glow') {
    return (
      <View pointerEvents="none" onLayout={onLayout} style={[{ position: 'absolute', top: 0, left: 0, right: 0, height }, style]}>
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id="g1" cx="0%" cy="0%" r="75%">
              <Stop offset={0} stopColor={t.keySpec.glow} stopOpacity={0.9} />
              <Stop offset={1} stopColor={t.keySpec.glowRest} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="g2" cx="100%" cy="10%" r="60%">
              <Stop offset={0} stopColor={t.keySpec.glowRest} stopOpacity={1} />
              <Stop offset={1} stopColor={t.keySpec.glowRest} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={width} height={height} fill="url(#g1)" />
          <Rect x={0} y={0} width={width} height={height} fill="url(#g2)" />
        </Svg>
        <Grain width={width} height={height} opacity={0.7} />
        <LinearGradient colors={[`${t.bg}00`, t.bg]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: height * 0.4 }} />
      </View>
    )
  }

  return (
    <View pointerEvents="none" onLayout={onLayout} style={[{ position: 'absolute', top: 0, left: 0, right: 0, height, overflow: 'hidden' }, style]}>
      {LAYOUTS[kind].map((blob, i) => (
        <AuroraBlob key={i} b={blob} i={i} width={width} height={height} colors={t.keySpec.aurora} clocks={[a, b]} />
      ))}
      <Grain width={width} height={height} opacity={0.5} />
      {/* melt into the ground */}
      <LinearGradient colors={[`${t.bg}00`, `${t.bg}99`, t.bg]} locations={[0, 0.55, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: height * 0.45 }} />
    </View>
  )
}

/**
 * Square cover for a group: a small aurora in the group's own key colour with its initial.
 * Covers are the one place a second key colour may appear on a screen — they are art.
 */
export const GroupCover = ({ id, name, size = 52 }: { id: string; name: string; size?: number }) => {
  const k = KEYS[keyFor(id)]
  const gid = useMemo(() => `c${id.replace(/[^a-zA-Z0-9]/g, '')}${size}`, [id, size])
  const letter = (name.trim()[0] ?? '?').toUpperCase()
  const seed = id.charCodeAt(id.length - 1) % 4
  const spots: [number, number, number][] = [
    [[0.1, 0.1, 1], [0.95, 0.3, 2], [0.5, 1.0, 3]],
    [[0.9, 0.05, 1], [0.1, 0.6, 3], [0.8, 0.95, 2]],
    [[0.2, 0.95, 1], [0.9, 0.7, 2], [0.4, 0.05, 4]],
    [[0.85, 0.85, 1], [0.05, 0.2, 2], [0.7, 0.1, 3]],
  ][seed] as [number, number, number][]
  return (
    <View style={{ width: size, height: size, borderRadius: Math.max(6, size * 0.16), overflow: 'hidden', backgroundColor: '#1C1C1C' }}>
      <Svg width={size} height={size}>
        <Defs>
          {spots.map(([x, y, c], i) => (
            <RadialGradient key={i} id={`${gid}${i}`} cx={x * size} cy={y * size} rx={size * 0.85} ry={size * 0.85} gradientUnits="userSpaceOnUse">
              <Stop offset={0} stopColor={k.aurora[c]} stopOpacity={0.95} />
              <Stop offset={1} stopColor={k.aurora[c]} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        <Rect x={0} y={0} width={size} height={size} fill={k.aurora[0]} opacity={0.6} />
        {spots.map((_, i) => (
          <Rect key={i} x={0} y={0} width={size} height={size} fill={`url(#${gid}${i})`} />
        ))}
      </Svg>
      <RNText
        style={{ position: 'absolute', left: size * 0.12, bottom: size * 0.04, color: '#FFFFFF', fontFamily: fonts.display, fontSize: size * 0.44, lineHeight: size * 0.56 }}
      >
        {letter}
      </RNText>
    </View>
  )
}

/** The mark: a plain white disc with the division sign. */
export const Mark = ({ size = 32 }: { size?: number }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
    <RNText style={{ fontFamily: fonts.display, fontSize: size * 0.62, lineHeight: size * 0.8, color: '#1C1C1C' }}>÷</RNText>
  </View>
)

