/** Store id helpers without importing LiveStore (safe for the Worker bundle). */
export const userStoreId = (userId: string) => `user-${userId}`
export const groupStoreId = (groupId: string) => `group-${groupId}`

export const parseStoreId = (storeId: string): { kind: 'user' | 'group'; id: string } | null => {
  const m = /^(user|group)-([A-Za-z0-9_-]{8,64})$/.exec(storeId)
  return m ? { kind: m[1] as 'user' | 'group', id: m[2]! } : null
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * Random URL-safe id, uniformly distributed (rejection sampling, no modulo bias).
 * 16 chars ≈ 95 bits. Works in RN (with crypto.getRandomValues polyfill), Workers and Node.
 */
export const newId = (size = 16) => {
  const limit = 256 - (256 % ALPHABET.length) // 248
  let id = ''
  while (id.length < size) {
    const bytes = new Uint8Array(size * 2)
    crypto.getRandomValues(bytes)
    for (const b of bytes) {
      if (b < limit) id += ALPHABET[b % ALPHABET.length]
      if (id.length === size) break
    }
  }
  return id
}
