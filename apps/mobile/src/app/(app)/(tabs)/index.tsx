import { Ionicons } from '@expo/vector-icons'
import { categoryOf, formatMoney } from '@splitter/core'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import Animated, { LinearTransition } from 'react-native-reanimated'

import { ActivityRow } from '../../../features/rows.tsx'
import { pullInbox, reconcileRemovedGroups, setTxnStatus } from '../../../lib/actions.ts'
import { useOnline } from '../../../lib/api.ts'
import { monthKey, monthLabel, relative } from '../../../lib/dates.ts'
import { useHub } from '../../../lib/hub.tsx'
import { usePrefs } from '../../../lib/prefs.ts'
import { needsReview, profile$, reviewTxns$, useBalanceTotals, useMonthSpend } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { fonts, radius, useTheme } from '../../../theme/index.tsx'
import { Mark } from '../../../ui/art.tsx'
import { Bars } from '../../../ui/charts.tsx'
import { Money, Screen, toast } from '../../../ui/layout.tsx'
import { fadeBody, rise } from '../../../ui/motion.ts'
import { Avatar, Button, Divider, Empty, SectionHeader, Tap, Text, Tile } from '../../../ui/primitives.tsx'

export default function Home() {
  const t = useTheme()
  const userStore = useUserStore()
  const profile = userStore.useQuery(profile$)
  const review = userStore.useQuery(reviewTxns$).filter(needsReview)
  const totals = useBalanceTotals()
  const month = monthKey(Date.now())
  const spend = useMonthSpend(month)
  const groups = useHub((s) => s.groups)
  const online = useOnline((s) => s.online)
  const hide = usePrefs((s) => s.hideAmounts)
  const [refreshing, setRefreshing] = useState(false)

  const activity = useMemo(
    () =>
      Object.values(groups)
        .flatMap((g) => g.activity.map((a) => ({ a, g })))
        .sort((x, y) => y.a.at - x.a.at)
        .slice(0, 6),
    [groups],
  )
  const groupCount = Object.keys(groups).length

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

  const money = (n: number) => (hide ? '••••' : formatMoney(n))
  const headline = totals.net === 0 ? 'You’re all square' : totals.net > 0 ? 'You’re owed' : 'You owe'
  const body =
    totals.owed && totals.owe
      ? `${money(totals.owed)} coming back, ${money(totals.owe)} to pay`
      : totals.owed
        ? `Across ${groupCount} group${groupCount === 1 ? '' : 's'}. Nudge them.`
        : totals.owe
          ? `Across ${groupCount} group${groupCount === 1 ? '' : 's'}. Settle up over UPI.`
          : groupCount
            ? 'Nobody owes anybody. Enjoy it.'
            : 'Start a group to split your first bill.'

  const today = new Date().getDate()
  const top = spend.categories[0]
  return (
    <Screen tabBar art="arcs" artHeight={360} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#FFFFFF" />}>
      {/* top bar: mark · status · privacy · you */}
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

      {/* hero: headline, figure, one line of meaning */}
      <Tap onPress={() => router.push('/groups')} scaleTo={0.99} haptic="none" accessibilityLabel="Balances" style={{ alignItems: 'center', paddingTop: 112, paddingBottom: 8 }}>
        <Animated.View entering={rise(0, 48)}>
          <Text variant="title" tone="accent" style={{ textAlign: 'center' }}>
            {headline}
          </Text>
        </Animated.View>
        <Animated.View entering={rise(1, 48)}>
          <Money amount={Math.abs(totals.net)} variant="hero" tone="accent" count style={{ textAlign: 'center', marginTop: 4 }} />
        </Animated.View>
        <Animated.View entering={fadeBody(800)}>
          <Text variant="body" tone="secondary" style={{ textAlign: 'center', marginTop: 6 }}>
            {body}
          </Text>
        </Animated.View>
      </Tap>

      {/* review queue */}
      <SectionHeader title={review.length ? `To review · ${review.length}` : 'To review'} action={review.length ? 'See all' : undefined} onAction={() => router.push('/review')} />
      {review.length === 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 6 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">Nothing to split</Text>
            <Text variant="caption" tone="secondary">
              New card and UPI spends from your mail land here.
            </Text>
          </View>
          <Button title="Mail" size="sm" variant="secondary" onPress={() => router.push('/mail')} />
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
          {review.slice(0, 8).map((txn, i) => {
            const cat = categoryOf(txn.category)
            return (
              <Animated.View key={txn.id} entering={rise(i, 16, 300)} layout={LinearTransition.duration(250)}>
                <View style={{ width: 220, padding: 16, gap: 14, borderRadius: radius.lg, backgroundColor: t.surface }}>
                  <Tap onPress={() => router.push(`/txn/${txn.id}`)} haptic="none" accessibilityLabel={txn.merchant}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Tile label={txn.merchant} size={36} />
                      <View style={{ flex: 1 }}>
                        <Text variant="bodyStrong" numberOfLines={1}>
                          {txn.merchant}
                        </Text>
                        <Text variant="caption" tone="secondary" numberOfLines={1}>
                          {cat.label} · {relative(txn.occurredAt)}
                        </Text>
                      </View>
                    </View>
                    <Money amount={txn.amount} currency={txn.currency} variant="title" style={{ marginTop: 14 }} />
                  </Tap>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Button testID={`split-${txn.id}`} title="Split" size="sm" style={{ flex: 1 }} onPress={() => router.push(`/expense/new?txnId=${txn.id}`)} />
                    <Button
                      title="Mine"
                      size="sm"
                      variant="secondary"
                      style={{ flex: 1 }}
                      onPress={() => {
                        setTxnStatus(userStore, txn.id, 'personal')
                        toast(`${txn.merchant} marked personal`)
                      }}
                    />
                  </View>
                </View>
              </Animated.View>
            )
          })}
        </ScrollView>
      )}

      {/* this month */}
      <SectionHeader title={monthLabel(month).split(' ')[0] ?? 'This month'} action="Insights" onAction={() => router.push('/spend')} />
      <Tap onPress={() => router.push('/spend')} haptic="none" scaleTo={0.99} accessibilityLabel="Monthly spend" style={{ gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View>
            <Money amount={spend.total} variant="stat" />
            <Text variant="caption" tone="secondary">
              your share, so far
            </Text>
          </View>
          {top ? (
            <View style={{ alignItems: 'flex-end' }}>
              <Text variant="subheading" tone="accent">
                {top.label}
              </Text>
              <Text variant="caption" tone="secondary">
                {Math.round((top.amount / Math.max(1, spend.total)) * 100)}% of it
              </Text>
            </View>
          ) : null}
        </View>
        <Bars values={spend.byDay} height={48} highlight={today - 1} />
      </Tap>

      {/* activity */}
      <SectionHeader title="Lately" />
      {activity.length === 0 ? (
        <Empty
          title="Start a group"
          body="Flatmates, a trip, or just you and a friend. Splitter keeps the maths."
          action={<Button title="New group" icon="add" size="md" onPress={() => router.push('/group/new')} />}
        />
      ) : (
        <View>
          {activity.map(({ a, g }, i) => (
            <Animated.View key={`${g.id}:${a.id}`} entering={rise(i, 16, 400)}>
              {i > 0 ? <Divider inset={50} /> : null}
              <ActivityRow a={a} members={g.members} myMemberId={g.myMemberId} groupName={g.name} currency={g.currency} onPress={() => router.push(`/group/${g.id}`)} />
            </Animated.View>
          ))}
        </View>
      )}
    </Screen>
  )
}
