// One-time rescue (native): changes made on this phone that the old sync engine (LiveStore) never
// got onto the server are read from its local event logs and sent as commands. Command ids are
// derived from the change itself, so re-running (or a change the server already has) is harmless.
import { parseStoreId } from '@splitter/schema'
import { Directory } from 'expo-file-system'
import * as SQLite from 'expo-sqlite'

import { commitRaw } from './data.ts'
import { kv } from './prefs.ts'

const EVENTLOG = 'livestore-eventlog@6.db'

/** Stable short id for a change (FNV-1a, two seeds). */
const idOf = (s: string) => {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
  }
  return `rs${a.toString(36)}${b.toString(36)}${s.length.toString(36)}`
}

export const rescueOldChanges = async (userId: string) => {
  const done = `splitter.rescued.v1.${userId}`
  if (kv.get(done, false)) return 0
  const base = SQLite.defaultDatabaseDirectory.replace(/^file:\/\//, '')
  const root = new Directory(`file://${base}`, `splitter/${userId}`)
  let sent = 0
  if (root.exists) {
    for (const entry of root.list()) {
      if (!(entry instanceof Directory)) continue
      const store = parseStoreId(entry.name)
      if (!store) continue
      const scope = `${store.kind === 'group' ? 'g' : 'u'}:${store.id}`
      let rows: { name: string; argsJson: string }[] = []
      try {
        const db = SQLite.openDatabaseSync(EVENTLOG, {}, `${base}/splitter/${userId}/${entry.name}`)
        rows = db.getAllSync<{ name: string; argsJson: string }>(
          `SELECT name, argsJson FROM eventlog
           WHERE seqNumGlobal > COALESCE((SELECT MAX(head) FROM __livestore_sync_status), -1)
              OR syncMetadataJson NOT LIKE '%"Some"%'
           ORDER BY seqNumGlobal, seqNumClient, seqNumRebaseGeneration`,
        )
        db.closeSync()
      } catch (e) {
        console.warn('rescue: could not read', entry.name, e)
        continue
      }
      const seen = new Set<string>()
      const cmds = rows
        .filter((r) => r.name.startsWith('v1.'))
        .map((r) => ({ id: idOf(`${scope}|${r.name}|${r.argsJson}`), name: r.name, args: JSON.parse(r.argsJson) as Record<string, unknown> }))
        .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
      if (cmds.length) {
        commitRaw(scope, cmds, { quiet: true })
        sent += cmds.length
      }
    }
  }
  kv.set(done, true)
  return sent
}
