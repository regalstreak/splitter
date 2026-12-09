import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { usePrefs } from '../lib/prefs.ts'
import { makePalette, type KeyName, type Palette } from './tokens.ts'

export * from './tokens.ts'

const ThemeContext = createContext<Palette>(makePalette('dark', 'violet'))

/** App-wide ground (dark / black). Default key is violet, Splitter's brand colour. */
export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const ground = usePrefs((s) => s.theme)
  const palette = useMemo(() => makePalette(ground, 'violet'), [ground])
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>
}

/** Sets the key colour for everything below it. One key per screen. */
export const KeyScope = ({ k, children }: { k: KeyName; children: ReactNode }) => {
  const ground = usePrefs((s) => s.theme)
  const palette = useMemo(() => makePalette(ground, k), [ground, k])
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
