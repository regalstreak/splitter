import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { usePrefs } from '../lib/prefs.ts'
import { makePalette, type Palette } from './tokens.ts'

export * from './tokens.ts'

const ThemeContext = createContext<Palette>(makePalette('dark'))

/** App-wide ground (dark / black). One key colour, blue, everywhere. */
export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const ground = usePrefs((s) => s.theme)
  const palette = useMemo(() => makePalette(ground), [ground])
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
