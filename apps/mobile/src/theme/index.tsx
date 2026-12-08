import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'

import { usePrefs } from '../lib/prefs.ts'
import { palettes, type Palette } from './tokens.ts'

export * from './tokens.ts'

const ThemeContext = createContext<Palette>(palettes.dark)

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const system = useColorScheme()
  const pref = usePrefs((s) => s.theme)
  const palette = useMemo(() => {
    if (pref === 'system') return system === 'light' ? palettes.light : palettes.dark
    return palettes[pref]
  }, [pref, system])
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
