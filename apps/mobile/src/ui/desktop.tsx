/**
 * Desktop shell for the web build.
 *
 * Everything here is web-only (`Platform.OS === 'web'` and a wide window); the native apps and the
 * narrow web layout keep the phone UI untouched. The shell replaces the phone chrome — the centred
 * 520px column, the bottom tab bar and the floating + button — with a persistent left sidebar and a
 * roomy main area, and gives pushed screens a dialog / right-hand sheet to live in.
 *
 * Nothing here invents a new look: same tokens, same type, same one-blue rule. It only spends the
 * extra pixels well.
 */
import { Ionicons } from '@expo/vector-icons'
import { router, usePathname } from 'expo-router'
import { createContext, useContext, useEffect, type ReactElement, type ReactNode } from 'react'
import { Platform, Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native'

import { fonts, radius, useTheme } from '../theme/index.tsx'
import { Mark } from './art.tsx'
import { Tap, Text } from './primitives.tsx'

/** Below this width the web app is a phone; at or above it, it's an app window. */
export const DESKTOP_MIN = 960

export const SIDEBAR_WIDTH = 248

/** True only on the web build in a window wide enough for the desktop shell. */
export const useDesktop = () => {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= DESKTOP_MIN
}

/** Width of the right-hand panel a page can show next to its main column. */
export const ASIDE_WIDTH = 380

/** True when the window also has room for a page's right-hand panel (otherwise it goes inline). */
export const useAsideColumn = () => {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= 1240
}

/** Set by the route dialog, so screens inside it keep their compact phone layout. */
const InDialog = createContext(false)
export const useInDialog = () => useContext(InDialog)

/** Desktop page layout applies: wide web window, and not inside a dialog. */
export const useDesktopPage = () => {
  const desktop = useDesktop()
  return desktop && !useContext(InDialog)
}

const FIXED = Platform.OS === 'web' ? ({ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 } as unknown as ViewStyle) : StyleSheet.absoluteFillObject

// ---- global web chrome ------------------------------------------------------------------------

/**
 * Focus rings, scrollbars and the flow art's video sizing. Injected once on desktop, re-coloured
 * with the theme. RNW writes inline styles at runtime, so the worker's CSP already allows this.
 */
const useDesktopChrome = (enabled: boolean) => {
  const t = useTheme()
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof document === 'undefined') return
    const id = 'splitter-desktop-css'
    let el = document.getElementById(id) as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = id
      document.head.appendChild(el)
    }
    const thumb = t.scheme === 'light' ? 'rgba(13,17,26,0.22)' : 'rgba(255,255,255,0.18)'
    const thumbHover = t.scheme === 'light' ? 'rgba(13,17,26,0.36)' : 'rgba(255,255,255,0.32)'
    el.textContent = `
      :root { --splitter-accent: ${t.accent}; }
      *:focus { outline: none; }
      *:focus-visible { outline: 2px solid var(--splitter-accent); outline-offset: 2px; border-radius: 8px; }
      ::-webkit-scrollbar { width: 11px; height: 11px; }
      ::-webkit-scrollbar-track { background: transparent; }
      ::-webkit-scrollbar-corner { background: transparent; }
      ::-webkit-scrollbar-thumb { background: ${thumb}; border-radius: 8px; border: 3px solid transparent; background-clip: content-box; }
      ::-webkit-scrollbar-thumb:hover { background: ${thumbHover}; border: 3px solid transparent; background-clip: content-box; }
      input, textarea { outline: none; }
      /* expo-video on web leaves the <video> at its intrinsic size; the flow band must fill */
      video { width: 100% !important; height: 100% !important; object-fit: cover !important; }
    `
  }, [enabled, t.accent, t.scheme])
}

// ---- shell ------------------------------------------------------------------------------------

const NAV: { href: string; label: string; icon: keyof typeof Ionicons.glyphMap; active: (path: string) => boolean }[] = [
  { href: '/', label: 'Home', icon: 'home-outline', active: (p) => p === '/' },
  { href: '/groups', label: 'Groups', icon: 'people-outline', active: (p) => p === '/groups' || p.startsWith('/group/') },
  { href: '/transactions', label: 'Transactions', icon: 'search-outline', active: (p) => p.startsWith('/transactions') },
  { href: '/budgets', label: 'Budgets', icon: 'pricetags-outline', active: (p) => p.startsWith('/budgets') },
  { href: '/mail', label: 'Mail', icon: 'mail-outline', active: (p) => p.startsWith('/mail') },
]

const SidebarItem = ({ href, label, icon, active, testID }: { href: string; label: string; icon: keyof typeof Ionicons.glyphMap; active: boolean; testID: string }) => {
  const t = useTheme()
  return (
    <Tap
      testID={testID}
      onPress={() => router.navigate(href as never)}
      haptic="select"
      scaleTo={0.985}
      hoverFill={t.surface2}
      hoverRadius={10}
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 42, paddingHorizontal: 12, borderRadius: 10, backgroundColor: active ? t.surface2 : 'transparent' }}
    >
      <Ionicons name={icon} size={19} color={active ? t.text : t.textSecondary} />
      <Text variant="label" tone={active ? 'primary' : 'secondary'} style={{ fontSize: 15, fontFamily: active ? fonts.textBold : fonts.textMedium }}>
        {label}
      </Text>
      {active ? <View style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: t.accent, position: 'absolute', left: 0 }} /> : null}
    </Tap>
  )
}

const Sidebar = () => {
  const t = useTheme()
  const path = usePathname()
  return (
    <View style={{ width: SIDEBAR_WIDTH, backgroundColor: t.bgElevated, borderRightWidth: 1, borderRightColor: t.border, paddingHorizontal: 14, paddingTop: 22, paddingBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, marginBottom: 26 }}>
        <Mark size={26} />
        <Text variant="heading" style={{ letterSpacing: -0.4 }}>
          Splitter
        </Text>
      </View>

      <Tap
        testID="sidebar-add-expense"
        onPress={() => router.push('/expense/new')}
        haptic="medium"
        scaleTo={0.98}
        hoverFill="rgba(255,255,255,0.14)"
        hoverRadius={radius.pill}
        accessibilityRole="button"
        accessibilityLabel="Add expense"
        style={{ height: 44, borderRadius: radius.pill, backgroundColor: t.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 22 }}
      >
        <Ionicons name="add" size={20} color={t.accentText} />
        <Text variant="button" style={{ color: t.accentText }}>
          Add expense
        </Text>
      </Tap>

      <View style={{ gap: 3 }}>
        {NAV.map((n) => (
          <SidebarItem key={n.href} href={n.href} label={n.label} icon={n.icon} active={n.active(path)} testID={`nav-${n.label.toLowerCase()}`} />
        ))}
      </View>

      <View style={{ flex: 1 }} />

      <View style={{ height: 1, backgroundColor: t.border, marginBottom: 10 }} />
      <SidebarItem href="/me" label="You" icon="person-outline" active={path.startsWith('/me')} testID="nav-you" />
      <Text variant="caption" tone="tertiary" style={{ paddingHorizontal: 12, marginTop: 8 }}>
        Splitter for web
      </Text>
    </View>
  )
}

/** Wraps the signed-in stack: sidebar + main area on desktop, a plain pass-through everywhere else. */
export const DesktopShell = ({ children }: { children: ReactNode }) => {
  const desktop = useDesktop()
  const t = useTheme()
  useDesktopChrome(desktop)
  if (!desktop) return <>{children}</>
  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: t.bg }}>
      <Sidebar />
      <View style={{ flex: 1, minWidth: 0, overflow: 'hidden', backgroundColor: t.bg }}>{children}</View>
    </View>
  )
}

// ---- route dialogs ------------------------------------------------------------------------------

/**
 * How pushed routes present on desktop. Forms open as a centred dialog over the page you were on,
 * details as a sheet from the right. Everything else is a normal page next to the sidebar.
 */
const DIALOGS: Record<string, { side?: 'right'; width: number; height?: number }> = {
  'expense/new': { width: 560, height: 720 },
  'expense/[groupId]/[id]': { width: 560, height: 720 },
  'txn/new': { width: 560, height: 720 },
  'group/new': { width: 560, height: 720 },
  'group/[id]/settle': { width: 560, height: 720 },
  'join/index': { width: 520, height: 560 },
  'join/[code]': { width: 520, height: 640 },
  'txn/[id]': { side: 'right', width: 480 },
  'group/[id]/settings': { side: 'right', width: 480 },
}

/** Stack options for a route: a transparent modal on desktop, so the page underneath stays put. */
export const desktopRouteOptions = (name: string) =>
  DIALOGS[name] ? { presentation: 'transparentModal' as const, animation: 'fade' as const, contentStyle: { backgroundColor: 'transparent' } } : null

/** `screenLayout` for the signed-in stack: wraps dialog routes in their frame on desktop. */
export const desktopScreenLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) => {
  const spec = DIALOGS[route.name]
  return spec ? <RouteDialog {...spec}>{children}</RouteDialog> : children
}

const close = () => (router.canGoBack() ? router.back() : router.replace('/'))

/** Scrim + frame. The screen inside renders its own header (with a close button) and body. */
const RouteDialog = ({ children, side, width, height }: { children: ReactNode; side?: 'right'; width: number; height?: number }) => {
  const t = useTheme()
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close()
    }
    // capture: React's root listener sits below window and would swallow the bubble
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const right = side === 'right'
  return (
    <View style={[FIXED, { flexDirection: 'row', alignItems: right ? 'stretch' : 'center', justifyContent: right ? 'flex-end' : 'center' }]}>
      <Pressable accessibilityLabel="Close" onPress={close} style={[StyleSheet.absoluteFill, { backgroundColor: t.overlay, cursor: 'auto' } as ViewStyle]} />
      <View
        style={{
          width,
          maxWidth: '94%',
          height: right ? '100%' : height,
          maxHeight: right ? undefined : '92%',
          backgroundColor: t.bg,
          borderRadius: right ? 0 : radius.xl,
          borderWidth: right ? 0 : 1,
          borderLeftWidth: 1,
          borderColor: t.border,
          overflow: 'hidden',
          shadowColor: '#000',
          shadowOpacity: t.scheme === 'light' ? 0.14 : 0.5,
          shadowRadius: 40,
          shadowOffset: { width: 0, height: 18 },
        }}
      >
        <InDialog.Provider value>{children}</InDialog.Provider>
      </View>
    </View>
  )
}
