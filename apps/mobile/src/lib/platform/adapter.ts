// LiveStore persistence (native): expo-sqlite databases in a per-account directory.
import { makePersistedAdapter } from '@livestore/adapter-expo'
import { makeWsSync } from '@livestore/sync-cf/client'
import { Directory } from 'expo-file-system'
import * as SQLite from 'expo-sqlite'

import { SYNC_URL } from '../config.ts'

const subdir = (userId: string) => `splitter/${userId}`
const adapters = new Map<string, ReturnType<typeof makePersistedAdapter>>()

/** One adapter per account; it serves both the user store and group stores. */
export const adapterFor = (userId: string, _kind: 'user' | 'group', _storeId: string) => {
  let a = adapters.get(userId)
  if (!a) {
    a = makePersistedAdapter({ storage: { subDirectory: subdir(userId) }, sync: { backend: makeWsSync({ url: SYNC_URL }) } })
    adapters.set(userId, a)
  }
  return a
}

export const forgetAdapters = (userId: string) => adapters.delete(userId)

/** Delete every local database for this account. Returns false if it must be retried. */
export const wipeLocalData = async (userId: string) => {
  try {
    const base = SQLite.defaultDatabaseDirectory.startsWith('file://') ? SQLite.defaultDatabaseDirectory : `file://${SQLite.defaultDatabaseDirectory}`
    const dir = new Directory(base, subdir(userId))
    if (dir.exists) dir.delete()
    return true
  } catch (e) {
    console.warn('local wipe failed; will retry on next launch', e)
    return false
  }
}
