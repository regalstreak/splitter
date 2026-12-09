import { makePersistedAdapter } from '@livestore/adapter-expo'
import { StoreRegistry, storeOptions, type Store } from '@livestore/livestore'
import { useStore } from '@livestore/react'
import { makeWsSync } from '@livestore/sync-cf/client'
import { groupSchema, groupStoreId, SyncPayload, userSchema, userStoreId } from '@splitter/schema'
import { unstable_batchedUpdates as batchUpdates } from 'react-native'
import { create } from 'zustand'

import { SYNC_URL } from './config.ts'
import { useMe, useSession } from './session.ts'

/** Each account's local databases live in their own directory, so sign-out can erase them. */
export const userDataSubdir = (userId: string) => `splitter/${userId}`

const adapters = new Map<string, ReturnType<typeof makePersistedAdapter>>()
const adapterFor = (userId: string) => {
  let a = adapters.get(userId)
  if (!a) {
    a = makePersistedAdapter({ storage: { subDirectory: userDataSubdir(userId) }, sync: { backend: makeWsSync({ url: SYNC_URL }) } })
    adapters.set(userId, a)
  }
  return a
}

const makeRegistry = () => new StoreRegistry({ defaultOptions: { batchUpdates, unusedCacheTime: Number.POSITIVE_INFINITY } })

/**
 * The store registry is replaceable: sign-out disposes it (closing every database and sync
 * connection) and the provider re-mounts with a fresh one.
 */
export const useRegistry = create<{ registry: StoreRegistry; generation: number }>(() => ({ registry: makeRegistry(), generation: 0 }))

export const resetStores = async (userId?: string) => {
  const old = useRegistry.getState().registry
  useRegistry.setState((st) => ({ registry: makeRegistry(), generation: st.generation + 1 }))
  if (userId) adapters.delete(userId)
  await old.dispose().catch((e) => console.warn('store dispose failed', e))
}

export const userStoreOptions = (userId: string, token: string) =>
  storeOptions({
    storeId: userStoreId(userId),
    schema: userSchema,
    adapter: adapterFor(userId),
    batchUpdates,
    syncPayloadSchema: SyncPayload,
    syncPayload: { authToken: token },
    logLevel: 'Warn',
  })

export const groupStoreOptions = (userId: string, groupId: string, token: string) =>
  storeOptions({
    storeId: groupStoreId(groupId),
    schema: groupSchema,
    adapter: adapterFor(userId),
    batchUpdates,
    syncPayloadSchema: SyncPayload,
    syncPayload: { authToken: token },
    logLevel: 'Warn',
  })

export const useUserStore = () => {
  const me = useMe()
  return useStore(userStoreOptions(me.userId, me.token))
}

export const useGroupStore = (groupId: string) => {
  const me = useMe()
  return useStore(groupStoreOptions(me.userId, groupId, me.token))
}

export type UserStore = Store<typeof userSchema>
export type GroupStore = Store<typeof groupSchema>

const session = () => {
  const s = useSession.getState().session
  if (!s) throw new Error('Not signed in')
  return s
}

/** Imperative access (outside React). */
export const getUserStore = () => {
  const s = session()
  return Promise.resolve(useRegistry.getState().registry.getOrLoadPromise(userStoreOptions(s.userId, s.token)))
}

export const getGroupStore = (groupId: string) => {
  const s = session()
  return Promise.resolve(useRegistry.getState().registry.getOrLoadPromise(groupStoreOptions(s.userId, groupId, s.token)))
}
