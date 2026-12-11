/** On-device rows (native): SQLite via expo-sqlite, one database file per account. */
import { deleteDatabaseAsync, openDatabaseAsync } from 'expo-sqlite'

import { sqlStore, type SqlExec } from '../localdb/sql.ts'
import type { LocalStore } from '../localdb/types.ts'

export const openLocalStore = async (userId: string): Promise<LocalStore> => {
  const name = `splitter-data-${userId}.db`
  const db = await openDatabaseAsync(name)
  const exec = (d: { execAsync(s: string): Promise<void>; runAsync(s: string, p: (string | number | null)[]): Promise<unknown>; getAllAsync<T>(s: string, p: (string | number | null)[]): Promise<T[]> }): SqlExec => ({
    exec: (sql) => d.execAsync(sql),
    run: async (sql, params) => void (await d.runAsync(sql, params)),
    all: (sql, params) => d.getAllAsync(sql, params),
  })
  return sqlStore({
    ...exec(db),
    // a separate connection: reads on the main one keep seeing the last committed state meanwhile
    tx: (fn) => db.withExclusiveTransactionAsync((txn) => fn(exec(txn))),
    close: () => db.closeAsync(),
    destroy: async () => {
      await db.closeAsync()
      await deleteDatabaseAsync(name)
    },
  })
}
