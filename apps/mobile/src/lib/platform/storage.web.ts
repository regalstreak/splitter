// Synchronous key-value storage for small preferences (web: localStorage).
export const syncStorage = {
  getItem: (key: string): string | null => globalThis.localStorage?.getItem(key) ?? null,
  setItem: (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
  removeItem: (key: string) => globalThis.localStorage?.removeItem(key),
}
