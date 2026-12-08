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
  accent: string
  accentText: string
  accentSoft: string
  positive: string
  positiveSoft: string
  negative: string
  negativeSoft: string
  warning: string
  overlay: string
  tabBar: string
  scheme: 'dark' | 'light'
}

const dark: Palette = {
  bg: '#0A0A0B',
  bgElevated: '#101012',
  surface: '#151518',
  surface2: '#1C1C20',
  surface3: '#26262B',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.13)',
  text: '#F5F5F7',
  textSecondary: '#A1A1AA',
  textTertiary: '#65656E',
  accent: '#C8F560',
  accentText: '#0A0A0B',
  accentSoft: 'rgba(200,245,96,0.12)',
  positive: '#4ADE80',
  positiveSoft: 'rgba(74,222,128,0.12)',
  negative: '#FB7185',
  negativeSoft: 'rgba(251,113,133,0.12)',
  warning: '#FBBF24',
  overlay: 'rgba(0,0,0,0.6)',
  tabBar: 'rgba(14,14,16,0.72)',
  scheme: 'dark',
}

export const palettes: Record<'dark' | 'light' | 'oled', Palette> = {
  dark,
  oled: {
    ...dark,
    bg: '#000000',
    bgElevated: '#060607',
    surface: '#0E0E10',
    surface2: '#161619',
    surface3: '#202024',
    tabBar: 'rgba(0,0,0,0.72)',
  },
  light: {
    bg: '#F3F3F5',
    bgElevated: '#FFFFFF',
    surface: '#FFFFFF',
    surface2: '#F0F0F3',
    surface3: '#E4E4E9',
    border: 'rgba(10,10,15,0.06)',
    borderStrong: 'rgba(10,10,15,0.12)',
    text: '#0B0B0F',
    textSecondary: '#5B5B66',
    textTertiary: '#9A9AA4',
    accent: '#C8F560',
    accentText: '#0A0A0B',
    accentSoft: 'rgba(132,204,22,0.16)',
    positive: '#16A34A',
    positiveSoft: 'rgba(22,163,74,0.1)',
    negative: '#E11D48',
    negativeSoft: 'rgba(225,29,72,0.08)',
    warning: '#D97706',
    overlay: 'rgba(0,0,0,0.35)',
    tabBar: 'rgba(255,255,255,0.78)',
    scheme: 'light',
  },
}

export const radius = { xs: 8, sm: 12, md: 16, lg: 22, xl: 28, pill: 999 }
export const space = (n: number) => n * 4

export const AVATAR_COLORS = ['#C8F560', '#7DD3FC', '#F9A8D4', '#FCD34D', '#A5B4FC', '#86EFAC', '#FDBA74', '#C4B5FD', '#67E8F9', '#FCA5A5']

export const colorFor = (seed: string) => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!
}
