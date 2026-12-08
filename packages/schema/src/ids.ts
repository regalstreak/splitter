/** Store id helpers without importing LiveStore (safe for the Worker bundle). */
export const userStoreId = (userId: string) => `user-${userId}`
export const groupStoreId = (groupId: string) => `group-${groupId}`

export const parseStoreId = (storeId: string): { kind: 'user' | 'group'; id: string } | null => {
  const m = /^(user|group)-([A-Za-z0-9_-]+)$/.exec(storeId)
  return m ? { kind: m[1] as 'user' | 'group', id: m[2]! } : null
}

/** Random URL-safe id (nanoid-ish). Works in RN (with crypto.getRandomValues polyfill), Workers and Node. */
export const newId = (size = 16) => {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  let id = ''
  for (let i = 0; i < size; i++) id += alphabet[bytes[i]! % alphabet.length]
  return id
}
