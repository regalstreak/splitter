import { LinearGradient } from 'expo-linear-gradient'
import { useEffect, useMemo, useState } from 'react'
import { Image, StyleSheet, Text as RNText, useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import Svg, { Defs, Ellipse, RadialGradient, Rect, Stop } from 'react-native-svg'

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

/**
 * Gradient stops for one "thermal" band: dark halo → ramp → hot core → ramp → halo, fading to
 * nothing on both sides so it melts into the ground. Offsets are in [from, to].
 */
const bandStops = (band: KeySpec['band'], from: number, to: number, idPrefix: string) => {
  const seq = [band[0], band[1], band[2], band[3], band[4], band[3], band[2], band[1], band[0]]
  const op = [0.5, 0.85, 1, 1, 1, 1, 1, 0.85, 0.5]
  const span = to - from
  const stops = [<Stop key={`${idPrefix}-a`} offset={0} stopColor={band[0]} stopOpacity={0} />, <Stop key={`${idPrefix}-b`} offset={from} stopColor={band[0]} stopOpacity={0} />]
  seq.forEach((c, i) => stops.push(<Stop key={`${idPrefix}-${i}`} offset={from + (span * (i + 0.5)) / seq.length} stopColor={c} stopOpacity={op[i]} />))
  stops.push(<Stop key={`${idPrefix}-y`} offset={Math.min(1, to + 0.03)} stopColor={band[0]} stopOpacity={0} />)
  stops.push(<Stop key={`${idPrefix}-z`} offset={1} stopColor={band[0]} stopOpacity={0} />)
  return stops
}

export type FieldKind = 'arcs' | 'corner' | 'glow'

/**
 * Background art for the top band of a screen. Colour lives here, at the edge; text sits on
 * ground below it. It breathes slowly on its own clock and never reacts to touch.
 */
export const Field = ({ kind = 'arcs', height = 340, style }: { kind?: FieldKind; height?: number; style?: StyleProp<ViewStyle> }) => {
  const t = useTheme()
  const { width: windowWidth } = useWindowDimensions()
  const band = t.keySpec.band
  const [measured, setMeasured] = useState(0)
  const p = useSharedValue(0)
  useEffect(() => {
    p.value = withRepeat(withTiming(1, { duration: motion.loopField, easing: Easing.inOut(Easing.sin) }), -1, true)
  }, [p])
  const breathe = useAnimatedStyle(() => ({ transform: [{ translateY: -6 + p.value * 12 }, { scaleX: 1 + p.value * 0.05 }] }))
  const breatheInner = useAnimatedStyle(() => ({ opacity: 0.55 + p.value * 0.35, transform: [{ translateY: 10 - p.value * 14 }] }))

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

  const corner = kind === 'corner'
  const cx = corner ? width * 0.92 : width / 2
  const cy = corner ? -height * 0.18 : -height * 0.3
  const rx = corner ? width * 0.95 : width * 0.98
  const ry = height * 1.18

  return (
    <View pointerEvents="none" onLayout={onLayout} style={[{ position: 'absolute', top: 0, left: 0, right: 0, height, overflow: 'hidden', opacity: 0.9 }, style]}>
      <Animated.View style={[StyleSheet.absoluteFill, breathe]}>
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id="outer" cx={cx} cy={cy} rx={rx} ry={ry} gradientUnits="userSpaceOnUse">
              {bandStops(band, 0.58, 0.98, 'o')}
            </RadialGradient>
          </Defs>
          <Ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="url(#outer)" />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, breatheInner]}>
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id="inner" cx={cx} cy={cy} rx={rx * 0.7} ry={ry * 0.62} gradientUnits="userSpaceOnUse">
              {bandStops(band, 0.62, 0.98, 'i')}
            </RadialGradient>
          </Defs>
          <Ellipse cx={cx} cy={cy} rx={rx * 0.7} ry={ry * 0.62} fill="url(#inner)" />
        </Svg>
      </Animated.View>
      <Grain width={width} height={height} opacity={0.55} />
      {/* melt the grain edge into the ground */}
      <LinearGradient colors={[`${t.bg}00`, t.bg]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: height * 0.3 }} />
    </View>
  )
}

/**
 * Square cover for a group: a small field in the group's own key colour with its initial.
 * Covers are the one place a second key colour may appear on a screen — they are art.
 */
export const GroupCover = ({ id, name, size = 52 }: { id: string; name: string; size?: number }) => {
  const k = KEYS[keyFor(id)]
  const gid = useMemo(() => `c${id.replace(/[^a-zA-Z0-9]/g, '')}${size}`, [id, size])
  const letter = (name.trim()[0] ?? '?').toUpperCase()
  const seed = id.charCodeAt(0) % 4
  const cx = [0.1, 0.9, 0.85, 0.15][seed]! * size
  const cy = [0.05, 0.1, 0.95, 0.9][seed]! * size
  return (
    <View style={{ width: size, height: size, borderRadius: Math.max(6, size * 0.16), overflow: 'hidden', backgroundColor: '#1C1C1C' }}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={gid} cx={cx} cy={cy} rx={size * 1.1} ry={size * 1.1} gradientUnits="userSpaceOnUse">
            {bandStops(k.band, 0.2, 0.95, gid)}
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={size} height={size} fill={k.ramp[0]} opacity={0.35} />
        <Rect x={0} y={0} width={size} height={size} fill={`url(#${gid})`} />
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

