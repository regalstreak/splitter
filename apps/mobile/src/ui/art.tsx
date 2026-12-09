import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia'
import { useIsFocused } from '@react-navigation/native'
import { useEffect, useMemo, useState } from 'react'
import { Text as RNText, useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import { cancelAnimation, Easing, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'

import { fonts, useTheme } from '../theme/index.tsx'

/**
 * "Flow": a domain-warped noise field (fbm fed through itself twice) mapped onto four blues, with
 * a soft ridge highlight and static grain. It drifts slowly on its own clock and fades into the
 * ground, so colour stays at the edge and text sits on plain background.
 *
 * mask: 0 = top band fading down, 1 = top-right corner, 2 = none (covers).
 */
const FLOW = Skia.RuntimeEffect.Make(`
uniform float2 res;
uniform float time;
uniform float seed;
uniform float mask;
uniform float grain;
uniform float3 c0;
uniform float3 c1;
uniform float3 c2;
uniform float3 c3;
uniform float3 bg;

float hash(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }

float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), u.x), mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x), u.y);
}

float fbm(float2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + float2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

half4 main(float2 xy) {
  float2 uv = xy / max(res.x, 1.0) * 2.2 + float2(seed, seed * 0.37);
  float t = time * 0.045;
  float2 q = float2(fbm(uv + float2(0.0, t)), fbm(uv + float2(5.2, 1.3) - t));
  float2 r = float2(fbm(uv + 3.2 * q + float2(1.7, 9.2) + 1.3 * t), fbm(uv + 3.2 * q + float2(8.3, 2.8) - t));
  float f = fbm(uv + 3.0 * r);

  float3 col = mix(c0, c1, clamp(f * f * 2.6, 0.0, 1.0));
  col = mix(col, c2, clamp(length(q) * 0.85 - 0.1, 0.0, 1.0));
  col = mix(col, c3, clamp(r.x * r.x * r.x * 2.2, 0.0, 1.0));
  col += c3 * smoothstep(0.62, 0.8, f) * 0.25;

  float m = 1.0;
  float v = xy.y / max(res.y, 1.0);
  if (mask < 0.5) {
    m = 1.0 - smoothstep(0.3, 1.0, v);
  } else if (mask < 1.5) {
    float2 d = float2((res.x - xy.x) / max(res.x, 1.0), v * 1.3);
    m = 1.0 - smoothstep(0.15, 0.95, length(d));
  }
  col = mix(bg, col, m);
  col += (hash(floor(xy)) - 0.5) * grain;
  return half4(half3(col), 1.0);
}
`)!

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** Seconds since mount, advancing only while the screen is focused. */
const useFlowClock = (animate: boolean) => {
  const time = useSharedValue(0)
  const focused = useIsFocused()
  useEffect(() => {
    if (!animate || !focused) {
      cancelAnimation(time)
      return
    }
    const from = time.value
    time.value = withRepeat(withTiming(from + 3600, { duration: 3600 * 1000, easing: Easing.linear }), -1, false)
    return () => cancelAnimation(time)
  }, [animate, focused, time])
  return time
}

export type FieldKind = 'flow' | 'corner' | 'glow'

/** Background art for the top band of a screen. Colour lives here; text sits on ground below. */
export const Field = ({ kind = 'flow', height = 340, style }: { kind?: FieldKind; height?: number; style?: StyleProp<ViewStyle> }) => {
  const t = useTheme()
  const { width: windowWidth } = useWindowDimensions()
  const [measured, setMeasured] = useState(0)
  const width = measured || windowWidth
  const time = useFlowClock(true)
  const [c0, c1, c2, c3] = t.keySpec.flow
  const fixed = useMemo(
    () => ({
      res: [width, height],
      seed: kind === 'glow' ? 3.1 : 0,
      mask: kind === 'corner' ? 1 : 0,
      grain: 0.05 * t.grain,
      c0: rgb(c0),
      c1: rgb(c1),
      c2: rgb(c2),
      c3: rgb(c3),
      bg: rgb(t.bg),
    }),
    [width, height, kind, t.grain, t.bg, c0, c1, c2, c3],
  )
  const uniforms = useDerivedValue(() => ({ ...fixed, time: time.value }), [fixed])
  return (
    <View
      pointerEvents="none"
      onLayout={(e: LayoutChangeEvent) => setMeasured(Math.round(e.nativeEvent.layout.width))}
      style={[{ position: 'absolute', top: 0, left: 0, right: 0, height, opacity: kind === 'glow' ? 0.8 : 1 }, style]}
    >
      <Canvas style={{ width, height }}>
        <Fill>
          <Shader source={FLOW} uniforms={uniforms} />
        </Fill>
      </Canvas>
    </View>
  )
}

/** Square cover for a group: a still frame of the flow, picked by the group id, with its initial. */
export const GroupCover = ({ id, name, size = 52 }: { id: string; name: string; size?: number }) => {
  const t = useTheme()
  const letter = (name.trim()[0] ?? '?').toUpperCase()
  const uniforms = useMemo(() => {
    let h = 0
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
    const [c0, c1, c2, c3] = t.keySpec.flow
    return { res: [size, size], time: (h % 997) * 3.7, seed: (h % 113) / 7, mask: 2, grain: 0.04 * t.grain, c0: rgb(c0), c1: rgb(c1), c2: rgb(c2), c3: rgb(c3), bg: rgb(t.bg) }
  }, [id, size, t])
  return (
    <View style={{ width: size, height: size, borderRadius: Math.max(6, size * 0.16), overflow: 'hidden', backgroundColor: t.surface2 }}>
      <Canvas style={{ width: size, height: size }}>
        <Fill>
          <Shader source={FLOW} uniforms={uniforms} />
        </Fill>
      </Canvas>
      <RNText
        style={{
          position: 'absolute',
          left: size * 0.12,
          bottom: size * 0.04,
          color: '#FFFFFF',
          fontFamily: fonts.display,
          fontSize: size * 0.44,
          lineHeight: size * 0.56,
          textShadowColor: 'rgba(0,0,0,0.25)',
          textShadowRadius: size * 0.08,
        }}
      >
        {letter}
      </RNText>
    </View>
  )
}

/** The mark: a pie with one share pulled out (see assets/brand/mark.svg). */
export const Mark = ({ size = 32 }: { size?: number }) => {
  const t = useTheme()
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path d="M53,53 L53,17 A36,36 0 1 1 17,53 Z" fill={t.ink} />
      <Path d="M45,45 L9,45 A36,36 0 0 1 45,9 Z" fill={t.accent} />
    </Svg>
  )
}
