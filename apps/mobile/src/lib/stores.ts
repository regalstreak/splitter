import { makePersistedAdapter } from '@livestore/adapter-expo'
import { StoreRegistry, storeOptions, type Store } from '@livestore/livestore'
import { useStore } from '@livestore/react'
import { makeWsSync } from '@livestore/sync-cf/client'
import { groupSchema, groupStoreId, SyncPayload, userSchema, userStoreId } from '@splitter/schema'
import { unstable_batchedUpdates as batchUpdates } from 'react-native'

import { SYNC_URL } from './config.ts'
import { useMe, useSession } from './session.ts'

/** One persisted adapter for all stores: each store gets its own SQLite files + WebSocket sync. */
const adapter = makePersistedAdapter({ sync: { backend: makeWsSync({ url: SYNC_URL }) } })

/** Global registry so non-React code (notification handlers) can reach stores too. */
export const storeRegistry = new StoreRegistry({ defaultOptions: { batchUpdates, unusedCacheTime: Number.POSITIVE_INFINITY } })

export const userStoreOptions = (userId: string, token: string) =>
  storeOptions({
    storeId: userStoreId(userId),
    schema: userSchema,
    adapter,
    batchUpdates,
    syncPayloadSchema: SyncPayload,
    syncPayload: { authToken: token },
    logLevel: 'Warn',
  })

export const groupStoreOptions = (groupId: string, token: string) =>
  storeOptions({
    storeId: groupStoreId(groupId),
    schema: groupSchema,
    adapter,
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
  return useStore(groupStoreOptions(groupId, me.token))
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
  return Promise.resolve(storeRegistry.getOrLoadPromise(userStoreOptions(s.userId, s.token)))
}

export const getGroupStore = (groupId: string) => {
  const s = session()
  return Promise.resolve(storeRegistry.getOrLoadPromise(groupStoreOptions(groupId, s.token)))
}
