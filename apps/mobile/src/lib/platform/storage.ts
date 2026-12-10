// Synchronous key-value storage for small preferences (native: SQLite-backed kv-store).
import Storage from 'expo-sqlite/kv-store'

export const syncStorage = {
  getItem: (key: string): string | null => Storage.getItemSync(key),
  setItem: (key: string, value: string) => Storage.setItemSync(key, value),
  removeItem: (key: string) => Storage.removeItemSync(key),
}
