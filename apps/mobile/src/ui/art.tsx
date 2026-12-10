import { useIsFocused } from '@react-navigation/native'
import { LinearGradient } from 'expo-linear-gradient'
import { useVideoPlayer, VideoView } from 'expo-video'
import { useEffect, useMemo } from 'react'
import { Image, Text as RNText, View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Path } from 'react-native-svg'

import { fonts, useTheme } from '../theme/index.tsx'

/**
 * "Flow" art is pre-rendered (scripts/render-flow.mjs) into seamless 20 s loops, one per palette.
 * Hardware video decode costs far less than running the shader live.
 */
const FLOW_VIDEO = {
  dark: require('../../assets/flow/flow-dark.mp4'),
  light: require('../../assets/flow/flow-light.mp4'),
}

const COVERS = {
  dark: [
    require('../../assets/flow/cover-dark-0.png'),
    require('../../assets/flow/cover-dark-1.png'),
    require('../../assets/flow/cover-dark-2.png'),
    require('../../assets/flow/cover-dark-3.png'),
    require('../../assets/flow/cover-dark-4.png'),
    require('../../assets/flow/cover-dark-5.png'),
    require('../../assets/flow/cover-dark-6.png'),
    require('../../assets/flow/cover-dark-7.png'),
    require('../../assets/flow/cover-dark-8.png'),
    require('../../assets/flow/cover-dark-9.png'),
    require('../../assets/flow/cover-dark-10.png'),
    require('../../assets/flow/cover-dark-11.png'),
  ],
  light: [
    require('../../assets/flow/cover-light-0.png'),
    require('../../assets/flow/cover-light-1.png'),
    require('../../assets/flow/cover-light-2.png'),
    require('../../assets/flow/cover-light-3.png'),
    require('../../assets/flow/cover-light-4.png'),
    require('../../assets/flow/cover-light-5.png'),
    require('../../assets/flow/cover-light-6.png'),
    require('../../assets/flow/cover-light-7.png'),
    require('../../assets/flow/cover-light-8.png'),
    require('../../assets/flow/cover-light-9.png'),
    require('../../assets/flow/cover-light-10.png'),
    require('../../assets/flow/cover-light-11.png'),
  ],
}

export type FieldKind = 'flow' | 'glow'

/** Background art for the top band of a screen. Plays only while its screen is focused. */
export const Field = ({ kind = 'flow', height = 340, style }: { kind?: FieldKind; height?: number; style?: StyleProp<ViewStyle> }) => {
  const t = useTheme()
  const focused = useIsFocused()
  const player = useVideoPlayer(FLOW_VIDEO[t.scheme], (p) => {
    p.loop = true
    p.muted = true
    p.audioMixingMode = 'mixWithOthers'
  })
  useEffect(() => {
    try {
      // on web play() returns a promise that rejects if the screen unmounts mid-start; harmless
      const r = focused ? (player.play() as unknown) : (player.pause() as unknown)
      ;(r as Promise<void> | undefined)?.catch?.(() => {})
    } catch {}
  }, [focused, player])
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height, overflow: 'hidden', opacity: kind === 'glow' ? 0.8 : 1, backgroundColor: t.bg }, style]}>
      {/* textureView: Android's default SurfaceView draws outside the view tree, so the gradient
          below never covered it (hard edge) and it left a black hole after screen transitions */}
      <VideoView
        player={player}
        nativeControls={false}
        contentFit="cover"
        allowsPictureInPicture={false}
        surfaceType="textureView"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 0 }}
      />
      {/* melt into the ground */}
      <LinearGradient colors={[`${t.bg}00`, `${t.bg}99`, t.bg]} locations={[0, 0.5, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: height * 0.7, zIndex: 1 }} />
    </View>
  )
}

/** Square cover for a group: a still from the flow, picked by the group id, with its initial. */
export const GroupCover = ({ id, name, size = 52 }: { id: string; name: string; size?: number }) => {
  const t = useTheme()
  const letter = (name.trim()[0] ?? '?').toUpperCase()
  const index = useMemo(() => {
    let h = 0
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
    return h % 12
  }, [id])
  return (
    <View style={{ width: size, height: size, borderRadius: Math.max(5, size * 0.18), overflow: 'hidden', backgroundColor: t.surface2 }}>
      <Image source={COVERS[t.scheme][index]} style={{ width: size, height: size }} fadeDuration={0} />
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
