/**
 * Splitter design tokens.
 *
 *  1. One dark ground. Pages sit on `bg`; nothing lighter than `surface` sits behind text.
 *  2. One key colour per screen (violet / peach / sky). Headlines, hero numbers, eyebrows, the
 *     primary action and the chart take `accent`. Never mix two keys on one screen.
 *  3. White belongs to the frame: chrome, list rows, body copy. Meaning comes from words
 *     ("you owe", "owes you"), not from a red/green pair.
 *  4. Colour lives in the aurora at the top edge (see ui/art.tsx). The middle of the screen is ground.
 *  5. Things arrive, then hold still. Fade + rise, no bounce.
 */

export type KeyName = 'violet' | 'peach' | 'sky'

export type KeySpec = {
  key: string
  glow: string
  glowRest: string
  /** colours for the aurora blobs, darkest → brightest. Art only, never text or controls. */
  aurora: readonly [string, string, string, string, string]
}

export const KEYS: Record<KeyName, KeySpec> = {
  violet: {
    key: '#B7A6FF',
    glow: '#47359A',
    glowRest: '#29223F',
    aurora: ['#3A2A8C', '#6A4BE0', '#A36BE8', '#E58BC4', '#F6B9A6'],
  },
  peach: {
    key: '#F7A48F',
    glow: '#8C3F3A',
    glowRest: '#3A2522',
    aurora: ['#7A2F45', '#C9506A', '#EE8A78', '#F6BC8E', '#9E7BEA'],
  },
  sky: {
    key: '#9DBDFF',
    glow: '#2D4A8F',
    glowRest: '#1F2840',
    aurora: ['#1F3486', '#3F66D8', '#7C9BF5', '#B09BF2', '#E6B8E8'],
  },
}

export type Palette = {
  bg: string
  bgElevated: string
  surface: string
  surface2: string
  surface3: string
  border: string
  borderStrong: string
  text: string
  textSecondary: string
  textTertiary: string
  /** the screen's key colour */
  accent: string
  accentText: string
  accentSoft: string
  keyName: KeyName
  keySpec: KeySpec
  /** money coming to you → key; money you owe → plain white. Words carry the meaning. */
  positive: string
  positiveSoft: string
  negative: string
  negativeSoft: string
  warning: string
  overlay: string
  scrim: string
  track: string
  tabBar: string
  scheme: 'dark'
}

const withKey = (base: Omit<Palette, 'accent' | 'accentSoft' | 'keyName' | 'keySpec' | 'positive' | 'positiveSoft' | 'warning'>, name: KeyName): Palette => {
  const k = KEYS[name]
  return {
    ...base,
    accent: k.key,
    accentSoft: k.glowRest,
    keyName: name,
    keySpec: k,
    positive: k.key,
    positiveSoft: k.glowRest,
    warning: k.key,
  }
}

const ground = {
  bg: '#1C1C1C',
  bgElevated: '#202020',
  surface: '#232323',
  surface2: '#2A2A2A',
  surface3: '#353535',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.12)',
  text: '#FFFFFF',
  textSecondary: 'rgba(255,255,255,0.62)',
  textTertiary: 'rgba(255,255,255,0.40)',
  accentText: '#1C1C1C',
  negative: '#FFFFFF',
  negativeSoft: '#2A2A2A',
  overlay: 'rgba(0,0,0,0.6)',
  scrim: 'rgba(28,28,28,0.65)',
  track: 'rgba(255,255,255,0.15)',
  tabBar: '#1C1C1C',
  scheme: 'dark' as const,
}

const black = {
  ...ground,
  bg: '#000000',
  bgElevated: '#0A0A0A',
  surface: '#121212',
  surface2: '#1A1A1A',
  surface3: '#262626',
  negativeSoft: '#1A1A1A',
  scrim: 'rgba(0,0,0,0.65)',
  tabBar: '#000000',
}

export type GroundName = 'dark' | 'black'

export const makePalette = (g: GroundName, key: KeyName): Palette => withKey(g === 'black' ? black : ground, key)

export const radius = { xs: 8, sm: 12, md: 12, lg: 16, xl: 20, pill: 999 }
export const space = (n: number) => n * 4

// ---- type -----------------------------------------------------------------------------------

export const fonts = {
  display: 'SplitterDisplayBlack',
  displayLight: 'SplitterDisplayLight',
  hero: 'SplitterHeroBlack',
  text: 'SplitterTextRegular',
  textMedium: 'SplitterTextMedium',
  textSemi: 'SplitterTextSemiBold',
  textBold: 'SplitterTextBold',
} as const

// ---- motion ---------------------------------------------------------------------------------

export const motion = {
  enter: 650,
  fade: 770,
  push: 380,
  morph: 250,
  stagger: 100,
  rise: 48,
  riseRow: 16,
  loopField: 5400,
} as const

/** Deterministic pick of a key colour for a thing (group covers etc). */
export const keyFor = (seed: string): KeyName => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return (['violet', 'peach', 'sky'] as const)[h % 3]!
}

/** @deprecated kept for callers that still want a stable seed colour (charts). */
export const colorFor = (seed: string) => KEYS[keyFor(seed)].key
