/**
 * LiveStore persistence (web): SQLite in OPFS, run by a leader worker per schema plus a shared
 * worker that coordinates tabs. The workers are pre-bundled into /livestore/ by
 * scripts/build-web-workers.mjs, because Metro can't bundle web workers.
 */
import { makePersistedAdapter } from '@livestore/adapter-web'

import { SYNC_URL } from '../config.ts'

/** OPFS directories can't be nested, so the account id is part of each store's directory name. */
const prefix = (userId: string) => `splitter-${userId}-`

const adapters = new Map<string, ReturnType<typeof makePersistedAdapter>>()

/** One adapter per store: LiveStore keeps each store in its own OPFS directory. */
export const adapterFor = (userId: string, kind: 'user' | 'group', storeId: string) => {
  const key = `${userId}:${storeId}`
  let a = adapters.get(key)
  if (!a) {
    const query = `schema=${kind}&sync=${encodeURIComponent(SYNC_URL)}`
    a = makePersistedAdapter({
      storage: { type: 'opfs', directory: `${prefix(userId)}${storeId.replace(/[^a-zA-Z0-9_-]/g, '_')}` },
      worker: ({ name }) => new Worker(`/livestore/worker.js?${query}`, { type: 'module', name }),
      sharedWorker: ({ name }) => new SharedWorker(`/livestore/shared-worker.js?${query}`, { type: 'module', name }),
    })
    adapters.set(key, a)
  }
  return a
}

export const forgetAdapters = (userId: string) => {
  for (const key of [...adapters.keys()]) if (key.startsWith(`${userId}:`)) adapters.delete(key)
}

/** Delete this account's OPFS databases. Returns false if it must be retried (e.g. still open). */
export const wipeLocalData = async (userId: string) => {
  try {
    const root = await navigator.storage.getDirectory()
    const names: string[] = []
    // @ts-expect-error: async iteration of directory handles isn't in every lib.dom version
    for await (const name of root.keys()) if (String(name).startsWith(prefix(userId))) names.push(String(name))
    for (const name of names) await root.removeEntry(name, { recursive: true })
    return true
  } catch (e) {
    console.warn('local wipe failed; will retry on next launch', e)
    return false
  }
}
