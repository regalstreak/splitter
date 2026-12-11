// Old local data (LiveStore's expo-sqlite databases) is only ever deleted now.
import { Directory } from 'expo-file-system'
import * as SQLite from 'expo-sqlite'

const subdir = (userId: string) => `splitter/${userId}`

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
