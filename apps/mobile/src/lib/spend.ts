import { userScope, type Txn } from '@splitter/schema'
import { useMemo } from 'react'

import { scanStored, useData, useUserSmall } from './data.ts'
import { useHub } from './hub.tsx'
import { useQuery } from './queries.ts'

export { canSplit, useFeedList, useMonthSpend, useOldestAt, type FeedItem, type MonthSpend } from './queries.ts'

export const useBudgets = () => useUserSmall().budgets
export const useProfile = () => useUserSmall().profile

/** Totals across all groups from my point of view. */
export const useBalanceTotals = () => {
  const groups = useHub((s) => s.groups)
  return useMemo(() => {
    let owed = 0
    let owe = 0
    for (const g of Object.values(groups)) {
      if (g.currency !== 'INR') continue
      for (const v of Object.values(g.withMe)) {
        if (v > 0) owed += v
        else owe += -v
      }
    }
    return { owed, owe, net: owed - owe }
  }, [groups])
}

/** Has a forwarded bank alert arrived since `since`? (looks at the latest transactions only) */
export const useForwardedSince = (since: number) => {
  const rev = useData((s) => (s.ready ? s.rev : -1))
  const uid = useData((s) => s.userId)
  return (
    useQuery(
      rev >= 0 && uid ? `forwarded:${since}` : null,
      async () => {
        const recent = await scanStored({ tbl: 'transactions', scope: userScope(uid!), limit: 200 })
        return recent.some((r) => (r.data as Txn).source === 'forward' && ((r.data as Txn).createdAt ?? 0) > since)
      },
      rev,
    ) ?? false
  )
}
