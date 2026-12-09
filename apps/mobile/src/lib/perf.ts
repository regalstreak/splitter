/** Dev-only: log derivations slow enough to cost a frame. */
export const timed = <T,>(label: string, fn: () => T): T => {
  if (!__DEV__) return fn()
  const t0 = performance.now()
  const out = fn()
  const ms = performance.now() - t0
  if (ms > 8) console.log(`[perf] ${label} ${ms.toFixed(1)}ms`)
  return out
}
