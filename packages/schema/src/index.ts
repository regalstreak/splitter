import { applyGroup } from './group.ts'
import { applyUser } from './user.ts'
import type { Doc } from './doc.ts'

export * from './doc.ts'
export * from './group.ts'
export * from './user.ts'
export * from './ids.ts'
export * from './ledger.ts'
export * from './needs.ts'

/** Apply a command to a scope's rows (group or user). */
export const applyCommand = (kind: 'group' | 'user', d: Doc, name: string, args: Record<string, unknown>) =>
  kind === 'group' ? applyGroup(d, name, args) : applyUser(d, name, args)
