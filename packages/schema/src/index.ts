import { Schema } from '@livestore/livestore'

export * from './group.ts'
export * from './user.ts'

export const SyncPayload = Schema.Struct({ authToken: Schema.String })
export type SyncPayload = typeof SyncPayload.Type

export * from './ids.ts'
export * from './ledger.ts'
