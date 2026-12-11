/** On-device rows (web): IndexedDB, one database per account. */
import { openIdb } from '../localdb/idb.ts'
import type { LocalStore } from '../localdb/types.ts'

export const openLocalStore = (userId: string): Promise<LocalStore> => openIdb(`splitter-data-${userId}`)
