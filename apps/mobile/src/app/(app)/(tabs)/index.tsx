import { Ionicons } from '@expo/vector-icons'
import { categoryOf, formatMoney } from '@splitter/core'
import { LinearGradient } from 'expo-linear-gradient'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated'

import { ActivityRow } from '../../../features/rows.tsx'
import { setTxnStatus, pullInbox } from '../../../lib/actions.ts'
import { useOnline } from '../../../lib/api.ts'
import { monthKey, relative } from '../../../lib/dates.ts'
import { useHub } from '../../../lib/hub.tsx'
import { usePrefs } from '../../../lib/prefs.ts'
import { needsReview, profile$, reviewTxns$, useBalanceTotals, useMonthSpend } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { radius, useTheme } from '../../../theme/index.tsx'
import { Bars } from '../../../ui/charts.tsx'
import { Money, Screen, toast } from '../../../ui/layout.tsx'
import { Avatar, Button, Card, Empty, IconBubble, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'

const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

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

  const refresh = async () => {
    setRefreshing(true)
    try {
      const n = await pullInbox()
      if (n > 0) toast(`${n} new transaction${n === 1 ? '' : 's'} from your mail`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setRefreshing(false)
    }
  }

  const today = new Date().getDate()
  return (
    <Screen tabBar refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.accent} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <View style={{ gap: 2 }}>
          <Text variant="label" tone="secondary">
            {greeting()}
          </Text>
          <Text variant="title">{profile?.name?.split(' ')[0] ?? 'there'}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {!online ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 28, borderRadius: radius.pill, backgroundColor: t.surface2 }}>
              <Ionicons name="cloud-offline" size={14} color={t.textSecondary} />
              <Text variant="caption" tone="secondary">
                Offline
              </Text>
            </View>
          ) : null}
          <Tap onPress={() => usePrefs.getState().set({ hideAmounts: !hide })} haptic="select" accessibilityLabel="Hide amounts">
            <Ionicons name={hide ? 'eye-off' : 'eye'} size={22} color={t.textSecondary} />
          </Tap>
          <Tap onPress={() => router.push('/me')} accessibilityLabel="Profile">
            <Avatar name={profile?.name ?? '?'} size={40} />
          </Tap>
        </View>
      </View>

      {/* Balance hero */}
      <Animated.View entering={FadeInDown.springify().damping(18)}>
        <Tap onPress={() => router.push('/groups')} scaleTo={0.985} haptic="none" accessibilityLabel="Balances">
          <View style={{ borderRadius: radius.xl, overflow: 'hidden', borderWidth: 1, borderColor: t.border }}>
            <LinearGradient colors={t.scheme === 'dark' ? ['#1B2410', '#121214'] : ['#EEFAD6', '#FFFFFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 22, gap: 18 }}>
              <View style={{ gap: 6 }}>
                <Text variant="label" tone="secondary">
                  {totals.net === 0 ? 'You’re all settled up' : totals.net > 0 ? 'Overall, you are owed' : 'Overall, you owe'}
                </Text>
                <Money amount={Math.abs(totals.net)} variant="hero" style={{ color: totals.net === 0 ? t.text : totals.net > 0 ? t.positive : t.negative }} />
              </View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1, padding: 14, borderRadius: radius.md, backgroundColor: t.scheme === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)', gap: 4 }}>
                  <Text variant="caption" tone="secondary">
                    Owed to you
                  </Text>
                  <Money amount={totals.owed} variant="subheading" style={{ color: t.positive }} />
                </View>
                <View style={{ flex: 1, padding: 14, borderRadius: radius.md, backgroundColor: t.scheme === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)', gap: 4 }}>
                  <Text variant="caption" tone="secondary">
                    You owe
                  </Text>
                  <Money amount={totals.owe} variant="subheading" style={{ color: t.negative }} />
                </View>
              </View>
            </LinearGradient>
          </View>
        </Tap>
      </Animated.View>

      {/* Review queue */}
      <SectionHeader title={`To review${review.length ? ` · ${review.length}` : ''}`} action={review.length ? 'Review all' : undefined} onAction={() => router.push('/review')} />
      {review.length === 0 ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <IconBubble emoji="✨" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong">All caught up</Text>
              <Text variant="caption" tone="secondary">
                New card & UPI spends from your mail land here to split.
              </Text>
            </View>
            <Button title="Mail" size="sm" variant="secondary" icon="mail" onPress={() => router.push('/mail')} />
          </View>
        </Card>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {review.slice(0, 8).map((txn, i) => {
            const cat = categoryOf(txn.category)
            return (
              <Animated.View key={txn.id} entering={FadeInDown.delay(i * 50).springify().damping(16)} layout={LinearTransition.springify()}>
                <Card style={{ width: 232, gap: 14 }}>
                  <Tap onPress={() => router.push(`/txn/${txn.id}`)} haptic="none" accessibilityLabel={txn.merchant}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <IconBubble emoji={cat.emoji} color={cat.color} size={36} />
                      <View style={{ flex: 1 }}>
                        <Text variant="bodyStrong" numberOfLines={1}>
                          {txn.merchant}
                        </Text>
                        <Text variant="caption" tone="tertiary" numberOfLines={1}>
                          {relative(txn.occurredAt)}
                        </Text>
                      </View>
                    </View>
                    <Money amount={txn.amount} currency={txn.currency} variant="heading" style={{ marginTop: 12 }} />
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
                </Card>
              </Animated.View>
            )
          })}
        </ScrollView>
      )}

      {/* Month spend */}
      <SectionHeader title="This month" action="Insights" onAction={() => router.push('/spend')} />
      <Tap onPress={() => router.push('/spend')} haptic="none" scaleTo={0.985} accessibilityLabel="Monthly spend">
        <Card style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <View style={{ gap: 4 }}>
              <Text variant="caption" tone="secondary">
                Your spend (your share only)
              </Text>
              <Money amount={spend.total} variant="title" />
            </View>
            {spend.categories[0] ? (
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <Text variant="caption" tone="tertiary">
                  Top category
                </Text>
                <Text variant="label">
                  {spend.categories[0].emoji} {spend.categories[0].label}
                </Text>
              </View>
            ) : null}
          </View>
          <Bars values={spend.byDay.slice(0, today)} height={56} highlight={today - 1} />
        </Card>
      </Tap>

      {/* Activity */}
      <SectionHeader title="Recent activity" />
      {activity.length === 0 ? (
        <Card>
          <Empty
            emoji="👋"
            title="Start a group"
            body="Flatmates, a trip, or just you and a friend — add expenses and Splitter keeps the math."
            action={<Button title="New group" icon="add" size="md" onPress={() => router.push('/group/new')} />}
          />
        </Card>
      ) : (
        <Card style={{ paddingVertical: 6 }}>
          {activity.map(({ a, g }) => (
            <ActivityRow key={`${g.id}:${a.id}`} a={a} members={g.members} myMemberId={g.myMemberId} groupName={g.name} currency={g.currency} onPress={() => router.push(`/group/${g.id}`)} />
          ))}
        </Card>
      )}
      {spend.total > 0 && hide === false ? (
        <Text variant="caption" tone="tertiary" style={{ textAlign: 'center', marginTop: 20 }}>
          {formatMoney(spend.total)} spent so far this month
        </Text>
      ) : null}
    </Screen>
  )
}
