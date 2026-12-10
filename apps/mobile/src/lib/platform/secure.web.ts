/**
 * Secrets (the session token) on web: localStorage. Browsers have no keychain; the site is served
 * with a strict Content-Security-Policy (no third-party or inline scripts), which is what keeps
 * other code from reading it. Sessions are revocable server-side from any device.
 */
export const secureStorage = {
  get: async (key: string) => globalThis.localStorage?.getItem(key) ?? null,
  set: async (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
  remove: async (key: string) => globalThis.localStorage?.removeItem(key),
}
