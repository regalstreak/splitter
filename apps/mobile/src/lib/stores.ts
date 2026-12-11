import type { CommandInput } from '@splitter/schema'

import { commitGroup, commitUser } from './data.ts'

/**
 * Write handles for my private data and for a group. `commit` queues commands (see data.ts): they
 * show immediately and are sent to the server in order.
 */
export type UserStore = { kind: 'user'; commit: (...cmds: CommandInput[]) => void }
export type GroupStore = { kind: 'group'; groupId: string; commit: (...cmds: CommandInput[]) => void }

const userStore: UserStore = { kind: 'user', commit: (...cmds) => commitUser(...cmds) }
const groupStores = new Map<string, GroupStore>()
const groupStore = (groupId: string) => {
  let s = groupStores.get(groupId)
  if (!s) groupStores.set(groupId, (s = { kind: 'group', groupId, commit: (...cmds) => commitGroup(groupId, ...cmds) }))
  return s
}

export const useUserStore = () => userStore
export const useGroupStore = (groupId: string) => groupStore(groupId)
export const getUserStore = async () => userStore
export const getGroupStore = async (groupId: string) => groupStore(groupId)
