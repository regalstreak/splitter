import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { DayHeader, FeedRow } from '../../../features/rows.tsx'
import { pullInbox, reconcileRemovedGroups } from '../../../lib/actions.ts'
import { useOnline } from '../../../lib/api.ts'
import { monthKey, monthLabel, shiftMonth, startOfDay } from '../../../lib/dates.ts'
import { useHub } from '../../../lib/hub.tsx'
import { usePrefs } from '../../../lib/prefs.ts'
import { profile$, useBalanceTotals, useFeed, useMonthSpend } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { fonts, radius, useTheme } from '../../../theme/index.tsx'
import { Mark } from '../../../ui/art.tsx'
import { Money, Screen, toast } from '../../../ui/layout.tsx'
import { fadeBody, rise } from '../../../ui/motion.ts'
import { Avatar, Button, Empty, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'
import { Bars } from '../../../ui/charts.tsx'

const PAGE = 40

/** Balance across groups, as a compact tile under the hero. */
const BalanceTile = ({ label, amount, muted }: { label: string; amount: number; muted?: boolean }) => {
  const t = useTheme()
  return (
    <Tap onPress={() => router.push('/groups')} haptic="none" scaleTo={0.97} accessibilityLabel={label} containerStyle={{ flex: 1 }} style={{ padding: 14, gap: 4, borderRadius: radius.lg, backgroundColor: t.surface }}>
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
      <Money amount={amount} variant="subheading" tone={muted ? 'secondary' : amount > 0 ? 'accent' : 'primary'} />
    </Tap>
  )
}

export default function Home() {
  const t = useTheme()
  const userStore = useUserStore()
  const profile = userStore.useQuery(profile$)
  const totals = useBalanceTotals()
  const month = monthKey(Date.now())
  const spend = useMonthSpend(month)
  const prev = useMonthSpend(shiftMonth(month, -1))
  const feed = useFeed()
  const groupCount = useHub((s) => Object.keys(s.groups).length)
  const online = useOnline((s) => s.online)
  const hide = usePrefs((s) => s.hideAmounts)
  const [refreshing, setRefreshing] = useState(false)
  const [limit, setLimit] = useState(PAGE)

  const refresh = async () => {
    setRefreshing(true)
    try {
      reconcileRemovedGroups().catch(() => {})
      const n = await pullInbox()
      if (n > 0) toast(`${n} new transaction${n === 1 ? '' : 's'} from your mail`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setRefreshing(false)
    }
  }

  // same number of days last month, so the comparison is fair mid-month
  const body = useMemo(() => {
    const day = new Date().getDate()
    const prevSoFar = prev.byDay.slice(0, day).reduce((s, v) => s + v, 0)
    if (!prevSoFar || !spend.total) return null
    const pct = Math.round(((spend.total - prevSoFar) / prevSoFar) * 100)
    const prevName = monthLabel(shiftMonth(month, -1)).split(' ')[0]
    return pct === 0 ? `Same as this point in ${prevName}` : `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than this point in ${prevName}`
  }, [spend.total, prev.byDay, month])

  const rows = useMemo(() => {
    const out: ({ kind: 'day'; at: number; key: string } | { kind: 'item'; item: (typeof feed)[number]; key: string })[] = []
    let last = -1
    for (const item of feed.slice(0, limit)) {
      const d = startOfDay(item.at)
      if (d !== last) out.push({ kind: 'day', at: d, key: `d${d}` })
      last = d
      out.push({ kind: 'item', item, key: item.key })
    }
    return out
  }, [feed, limit])

  const monthName = monthLabel(month).split(' ')[0]

  return (
    <Screen tabBar art="aurora" artHeight={340} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#FFFFFF" />}>
      {/* top bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44 }}>
        <Mark />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {!online ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 30, borderRadius: radius.pill, backgroundColor: t.scrim }}>
              <Ionicons name="cloud-offline" size={14} color="#FFFFFF" />
              <Text variant="caption" style={{ fontFamily: fonts.textBold }}>
                Offline
              </Text>
            </View>
          ) : null}
          <Tap
            testID="search"
            onPress={() => router.push('/transactions')}
            haptic="select"
            accessibilityLabel="Search transactions"
            style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.scrim, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="search" size={19} color="#FFFFFF" />
          </Tap>
          <Tap
            onPress={() => usePrefs.getState().set({ hideAmounts: !hide })}
            haptic="select"
            accessibilityLabel="Hide amounts"
            style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.scrim, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name={hide ? 'eye-off' : 'eye'} size={19} color="#FFFFFF" />
          </Tap>
          <Tap onPress={() => router.push('/me')} accessibilityLabel="Profile">
            <Avatar name={profile?.name ?? '?'} size={40} />
          </Tap>
        </View>
      </View>

      {/* hero: what this month cost you */}
      <Tap onPress={() => router.push('/insights')} scaleTo={0.99} haptic="none" accessibilityLabel="Insights" style={{ alignItems: 'center', paddingTop: 76, paddingBottom: 4 }}>
        <Animated.View entering={rise(0, 48)}>
          <Text variant="title" tone="accent" style={{ textAlign: 'center' }}>
            Spent in {monthName}
          </Text>
        </Animated.View>
        <Animated.View entering={rise(1, 48)}>
          <Money amount={spend.total} variant="hero" tone="accent" count style={{ textAlign: 'center', marginTop: 4 }} />
        </Animated.View>
        {body ? (
          <Animated.View entering={fadeBody(800)}>
            <Text variant="body" tone="secondary" style={{ textAlign: 'center', marginTop: 6 }}>
              {body}
            </Text>
          </Animated.View>
        ) : null}
      </Tap>

      {/* balances */}
      {groupCount > 0 ? (
        <Animated.View entering={fadeBody(900)} style={{ flexDirection: 'row', gap: 10, marginTop: 28 }}>
          {totals.owed === 0 && totals.owe === 0 ? (
            <BalanceTile label={`All square across ${groupCount} group${groupCount === 1 ? '' : 's'}`} amount={0} muted />
          ) : (
            <>
              <BalanceTile label="You’re owed" amount={totals.owed} muted={totals.owed === 0} />
              <BalanceTile label="You owe" amount={totals.owe} muted={totals.owe === 0} />
            </>
          )}
        </Animated.View>
      ) : null}

      {/* this month at a glance; the full breakdown lives in Insights */}
      {spend.total > 0 ? (
        <>
          <SectionHeader title={monthName ?? 'This month'} action="Insights" onAction={() => router.push('/insights')} />
          <Tap onPress={() => router.push('/insights')} haptic="none" scaleTo={0.99} accessibilityLabel="Daily spend">
            <Bars values={spend.byDay} height={56} highlight={new Date().getDate() - 1} />
          </Tap>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, marginTop: 16 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
            {spend.categories.slice(0, 5).map((c) => (
              <Tap
                key={c.id}
                onPress={() => router.push(`/transactions?category=${c.id}&month=${month}`)}
                haptic="none"
                scaleTo={0.96}
                accessibilityLabel={c.label}
                style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.lg, backgroundColor: t.surface, gap: 2 }}
              >
                <Text variant="caption" tone="secondary">
                  {c.label} · {Math.round((c.amount / spend.total) * 100)}%
                </Text>
                <Money amount={c.amount} variant="bodyStrong" />
              </Tap>
            ))}
          </ScrollView>
        </>
      ) : null}

      {/* every transaction, newest first */}
      {feed.length === 0 ? (
        <Empty
          title="No spends yet"
          body="Connect your mail and card and UPI spends show up here on their own. Or add one by hand."
          action={
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Connect mail" size="md" onPress={() => router.push('/mail')} />
              <Button title="Add a spend" size="md" variant="secondary" onPress={() => router.push('/txn/new')} />
            </View>
          }
        />
      ) : (
        <View style={{ marginTop: 12 }}>
          {rows.map((r) => (r.kind === 'day' ? <DayHeader key={r.key} at={r.at} /> : <FeedRow key={r.key} item={r.item} />))}
          {feed.length > limit ? <Button title="Show older" variant="secondary" size="md" style={{ marginTop: 16 }} onPress={() => setLimit((l) => l + PAGE)} /> : null}
        </View>
      )}
    </Screen>
  )
}
