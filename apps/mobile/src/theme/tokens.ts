/**
 * Splitter design tokens.
 *
 *  1. One ground per theme (black default, dark, light). Pages sit on `bg`; cards on `surface`.
 *  2. One key colour for the whole app: blue. Headlines, hero numbers, eyebrows, the primary
 *     action and the chart take `accent`. Nothing else is coloured.
 *  3. `ink` belongs to the frame: chrome, list rows, body copy. Meaning comes from words
 *     ("you owe", "owes you"), not from a red/green pair.
 *  4. Colour lives in the flow art at the top edge (see ui/art.tsx). The middle of the screen is ground.
 *  5. Things arrive, then hold still. Fade + rise, no bounce.
 */

export type KeyName = 'blue'

export type KeySpec = {
  key: string
  glow: string
  glowRest: string
  /** the flow shader's four colours, deepest → brightest. Art only, never text or controls. */
  flow: readonly [string, string, string, string]
}

export const KEYS: Record<KeyName, KeySpec> = {
  blue: {
    key: '#8FB6FF',
    glow: '#264A9C',
    glowRest: '#1B2640',
    flow: ['#030A24', '#0F2D8C', '#2F6BEA', '#B9D4FF'],
  },
}

/** The same blue, tuned for a light ground: deeper key for contrast, paler flow. */
const LIGHT_KEY: KeySpec = {
  key: '#2563EB',
  glow: '#BFD3FF',
  glowRest: '#E3ECFF',
  flow: ['#DCE7FF', '#A9C4FF', '#5C8DF6', '#FFFFFF'],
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
  /** the key colour (blue) */
  accent: string
  accentText: string
  accentSoft: string
  keySpec: KeySpec
  /** money coming to you → key; money you owe → plain text. Words carry the meaning. */
  positive: string
  positiveSoft: string
  negative: string
  negativeSoft: string
  warning: string
  danger: string
  overlay: string
  scrim: string
  track: string
  tabBar: string
  /** the frame: tab icons, the add button, toasts, chart highlight. White on dark, ink on light. */
  ink: string
  inkMuted: string
  /** text / icons sitting on `ink` */
  onInk: string
  /** how strong the grain over the aurora is */
  grain: number
  scheme: 'dark' | 'light'
}

type Ground = Omit<Palette, 'accent' | 'accentSoft' | 'keySpec' | 'positive' | 'positiveSoft' | 'warning'>

const withKey = (base: Ground, k: KeySpec): Palette => ({
  ...base,
  accent: k.key,
  accentSoft: k.glowRest,
  keySpec: k,
  positive: k.key,
  positiveSoft: k.glowRest,
  warning: k.key,
})

const dark: Ground = {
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
  accentText: '#0B1220',
  negative: '#FFFFFF',
  negativeSoft: '#2A2A2A',
  danger: '#FF8F8F',
  overlay: 'rgba(0,0,0,0.6)',
  scrim: 'rgba(28,28,28,0.65)',
  track: 'rgba(255,255,255,0.15)',
  tabBar: '#1C1C1C',
  ink: '#FFFFFF',
  inkMuted: 'rgba(255,255,255,0.45)',
  onInk: '#111111',
  grain: 1,
  scheme: 'dark',
}

const black: Ground = {
  ...dark,
  bg: '#000000',
  bgElevated: '#0A0A0A',
  surface: '#121212',
  surface2: '#1A1A1A',
  surface3: '#262626',
  negativeSoft: '#1A1A1A',
  scrim: 'rgba(0,0,0,0.65)',
  tabBar: '#000000',
}

const light: Ground = {
  bg: '#F5F6FA',
  bgElevated: '#FFFFFF',
  surface: '#FFFFFF',
  surface2: '#ECEEF4',
  surface3: '#E0E3EC',
  border: 'rgba(13,17,26,0.07)',
  borderStrong: 'rgba(13,17,26,0.13)',
  text: '#0D111A',
  textSecondary: 'rgba(13,17,26,0.62)',
  textTertiary: 'rgba(13,17,26,0.42)',
  accentText: '#FFFFFF',
  negative: '#0D111A',
  negativeSoft: '#ECEEF4',
  danger: '#D93A3A',
  overlay: 'rgba(13,17,26,0.35)',
  scrim: 'rgba(255,255,255,0.72)',
  track: 'rgba(13,17,26,0.12)',
  tabBar: '#F5F6FA',
  ink: '#0D111A',
  inkMuted: 'rgba(13,17,26,0.42)',
  onInk: '#FFFFFF',
  grain: 0.35,
  scheme: 'light',
}

export type GroundName = 'black' | 'dark' | 'light'

export const makePalette = (g: GroundName): Palette =>
  g === 'light' ? withKey(light, LIGHT_KEY) : withKey(g === 'dark' ? dark : black, KEYS.blue)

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
