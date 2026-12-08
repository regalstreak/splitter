import { getRandomValues, randomUUID } from 'expo-crypto'

// LiveStore + our id helpers need WebCrypto randomness.
const g = globalThis as unknown as { crypto: { getRandomValues?: unknown; randomUUID?: unknown } }
g.crypto = g.crypto ?? {}
g.crypto.getRandomValues = (arr: Uint8Array) => getRandomValues(arr as never)
if (!g.crypto.randomUUID) g.crypto.randomUUID = randomUUID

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
