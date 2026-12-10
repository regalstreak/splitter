import { getRandomValues, randomUUID } from 'expo-crypto'
import { Alert, Platform, type AlertButton } from 'react-native'

// LiveStore + our id helpers need WebCrypto randomness. Browsers have it (and `crypto` is read-only there).
const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown; randomUUID?: unknown } }
if (typeof g.crypto?.getRandomValues !== 'function') {
  if (!g.crypto) g.crypto = {}
  g.crypto.getRandomValues = (arr: Uint8Array) => getRandomValues(arr as never)
}
if (g.crypto && !g.crypto.randomUUID) g.crypto.randomUUID = randomUUID

const perf = globalThis.performance as unknown as { mark?: unknown; measure?: unknown }
perf.mark = perf.mark ?? (() => {})
perf.measure = perf.measure ?? (() => {})

// Hermes (RN 0.81) lacks some ES2023 array methods that LiveStore / Effect use.
const AP = Array.prototype as unknown as Record<string, unknown>
if (!AP.toSorted)
  AP.toSorted = function <T>(this: T[], compare?: (a: T, b: T) => number) {
    return [...this].sort(compare)
  }
if (!AP.toReversed)
  AP.toReversed = function <T>(this: T[]) {
    return [...this].reverse()
  }
if (!AP.toSpliced)
  AP.toSpliced = function <T>(this: T[], start: number, deleteCount?: number, ...items: T[]) {
    const copy = [...this]
    copy.splice(start, deleteCount ?? copy.length - start, ...items)
    return copy
  }
if (!AP.with)
  AP.with = function <T>(this: T[], index: number, value: T) {
    const copy = [...this]
    copy[index < 0 ? copy.length + index : index] = value
    return copy
  }
if (!AP.findLast)
  AP.findLast = function <T>(this: T[], pred: (v: T, i: number, a: T[]) => boolean) {
    for (let i = this.length - 1; i >= 0; i--) if (pred(this[i]!, i, this)) return this[i]
    return undefined
  }
if (!AP.findLastIndex)
  AP.findLastIndex = function <T>(this: T[], pred: (v: T, i: number, a: T[]) => boolean) {
    for (let i = this.length - 1; i >= 0; i--) if (pred(this[i]!, i, this)) return i
    return -1
  }

// react-native-web's Alert.alert is a no-op, which would silently swallow every confirmation
// ("Delete this expense?"). On web, use the browser's own dialogs: OK runs the non-cancel action.
if (Platform.OS === 'web') {
  // Ask the browser to keep the offline database (Safari otherwise clears data for sites you
  // haven't used in a while). Granted silently for installed / frequently used sites.
  ;(globalThis.navigator as Navigator | undefined)?.storage?.persist?.().catch(() => {})
  // A <video> that unmounts while starting rejects play() with AbortError; nothing to handle.
  globalThis.addEventListener?.('unhandledrejection', (e: PromiseRejectionEvent) => {
    if ((e.reason as { name?: string } | undefined)?.name === 'AbortError') e.preventDefault()
  })
  Alert.alert = (title: string, message?: string, buttons?: AlertButton[]) => {
    const text = message ? `${title}\n\n${message}` : title
    const actions = (buttons ?? []).filter((b) => b.style !== 'cancel')
    const cancel = (buttons ?? []).find((b) => b.style === 'cancel')
    if (actions.length <= 1 && !cancel) {
      globalThis.alert(text)
      actions[0]?.onPress?.()
      return
    }
    // with several actions, the last one is the primary (that's how the app orders them)
    if (globalThis.confirm(text)) actions[actions.length - 1]?.onPress?.()
    else cancel?.onPress?.()
  }
}
