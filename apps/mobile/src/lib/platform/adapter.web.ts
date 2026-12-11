/**
 * LiveStore persistence (web): SQLite in OPFS, run by a leader worker per schema plus a shared
 * worker that coordinates tabs. The workers are pre-bundled into /livestore/ by
 * scripts/build-web-workers.mjs, because Metro can't bundle web workers.
 */
import { makePersistedAdapter, makeSingleTabAdapter } from '@livestore/adapter-web'
import { Effect } from 'effect'

import { SYNC_URL } from '../config.ts'

/** OPFS directories can't be nested, so the account id is part of each store's directory name. */
const prefix = (userId: string) => `splitter-${userId}-`

/**
 * Android browsers always use LiveStore's single-tab mode (sync worker owned by the page). Chrome
 * 148+ re-enabled SharedWorker on Android, but Android freezes and kills it unpredictably: a stuck
 * shared worker survives reloads and sign-outs, and new pages attach to it and never sync again
 * (seen on Chrome 158: no sync connection for 14h, across a sign-out and sign-in).
 */
export const isAndroidWeb = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

const adapters = new Map<string, ReturnType<typeof makePersistedAdapter>>()

/** One adapter per store: LiveStore keeps each store in its own OPFS directory. */
export const adapterFor = (userId: string, kind: 'user' | 'group', storeId: string) => {
  const key = `${userId}:${storeId}`
  let a = adapters.get(key)
  if (!a) {
    const query = `schema=${kind}&sync=${encodeURIComponent(SYNC_URL)}`
    const storage = { type: 'opfs' as const, directory: `${prefix(userId)}${storeId.replace(/[^a-zA-Z0-9_-]/g, '_')}` }
    const worker = ({ name }: { name: string }) => new Worker(`/livestore/worker.js?${query}`, { type: 'module', name })
    a = isAndroidWeb()
      ? afterOpfsReleased(storage.directory, makeSingleTabAdapter({ storage, worker }))
      : makePersistedAdapter({
          storage,
          worker,
          sharedWorker: ({ name }) => new SharedWorker(`/livestore/shared-worker.js?${query}`, { type: 'module', name }),
        })
    adapters.set(key, a)
  }
  return a
}

type Adapter = ReturnType<typeof makePersistedAdapter>

/**
 * Single-tab mode: the database worker belongs to the page. When a page loads in the same tab
 * (invite link → app, reload, sign-out), the previous page's worker can still hold the database
 * files for a moment. Opening them then fails with NoModificationAllowedError and LiveStore shuts
 * the store down for good: a black screen. So before opening, wait until nothing holds them.
 */
const afterOpfsReleased = (directory: string, inner: Adapter): Adapter =>
  ((args: Parameters<Adapter>[0]) => Effect.andThen(Effect.promise(() => waitForUnlocked(directory)), inner(args))) as Adapter

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** True if another context holds a file under `dir` open (a sync access handle is exclusive). */
const anyLocked = async (dir: FileSystemDirectoryHandle): Promise<boolean> => {
  // @ts-expect-error: async iteration of directory handles isn't in every lib.dom version
  for await (const [, entry] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (entry.kind === 'directory') {
      if (await anyLocked(entry as FileSystemDirectoryHandle)) return true
      continue
    }
    try {
      // a writable stream needs a shared lock: refused while a worker has the file exclusively.
      // Nothing is written; abort() discards the (empty) swap file.
      const w = await (entry as FileSystemFileHandle).createWritable({ keepExistingData: true })
      await w.abort()
    } catch (e) {
      if ((e as Error).name === 'NoModificationAllowedError') return true
    }
  }
  return false
}

const waitForUnlocked = async (directory: string, timeoutMs = 10_000) => {
  try {
    const root = await navigator.storage.getDirectory()
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      let locked = false
      // @ts-expect-error: see above
      for await (const [name, entry] of root.entries() as AsyncIterable<[string, FileSystemHandle]>) {
        if (entry.kind === 'directory' && name.startsWith(directory) && (await anyLocked(entry as FileSystemDirectoryHandle))) {
          locked = true
          break
        }
      }
      if (!locked) return
      await sleep(150)
    }
  } catch {
    // no OPFS (private mode) or no createWritable: nothing to wait for
  }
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
