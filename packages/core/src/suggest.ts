/**
 * Split suggestions: which group should a new transaction be split with?
 * The app keeps a small hint table (merchantKey → group usage) and uploads it to the server
 * so push notifications can offer a one-tap "Split with <group>" action.
 */

export type GroupHint = { groupId: string; groupName: string; emoji?: string; memberCount: number }

export type SplitHints = {
  /** merchantKey → most recent group used for that merchant */
  merchants: Record<string, GroupHint & { count: number; lastUsed: number }>
  /** Last group anything was split with. */
  recent?: GroupHint & { lastUsed: number }
  /** The user's most-used group overall. */
  favourite?: GroupHint & { count: number }
}

export const emptyHints = (): SplitHints => ({ merchants: {} })

export const recordSplit = (hints: SplitHints, merchantKey: string, group: GroupHint, now: number, groupCounts: Record<string, number>): SplitHints => {
  const prev = hints.merchants[merchantKey]
  const merchants = {
    ...hints.merchants,
    [merchantKey]: { ...group, count: prev?.groupId === group.groupId ? prev.count + 1 : 1, lastUsed: now },
  }
  // keep the table small: newest 200 merchants
  const trimmed = Object.fromEntries(
    Object.entries(merchants)
      .sort((a, b) => b[1].lastUsed - a[1].lastUsed)
      .slice(0, 200),
  )
  const favouriteId = Object.entries(groupCounts).sort((a, b) => b[1] - a[1])[0]?.[0]
  const favourite =
    favouriteId === group.groupId
      ? { ...group, count: groupCounts[favouriteId] ?? 1 }
      : hints.favourite && hints.favourite.groupId === favouriteId
        ? { ...hints.favourite, count: groupCounts[favouriteId] ?? hints.favourite.count }
        : hints.favourite
  return { merchants: trimmed, recent: { ...group, lastUsed: now }, favourite }
}

export const suggestGroup = (hints: SplitHints | null | undefined, merchantKey: string, now = Date.now()): GroupHint | null => {
  if (!hints) return null
  const byMerchant = hints.merchants[merchantKey]
  if (byMerchant) return byMerchant
  // Recent group if used in the last 3 days (e.g. an ongoing trip), else favourite.
  if (hints.recent && now - hints.recent.lastUsed < 3 * 864e5) return hints.recent
  return hints.favourite ?? hints.recent ?? null
}
