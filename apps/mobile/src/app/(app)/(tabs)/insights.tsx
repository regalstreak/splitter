import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import Animated from 'react-native-reanimated'

import { monthKey, monthLabel, monthRange, shiftMonth } from '../../../lib/dates.ts'
import { budgets$, useMonthSpend } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { categoryOf } from '@splitter/core'
import { fonts } from '../../../theme/index.tsx'
import { Bars } from '../../../ui/charts.tsx'
import { Money, PageTitle, Screen } from '../../../ui/layout.tsx'
import { fadeBody, rise } from '../../../ui/motion.ts'
import { Button, Divider, Empty, IconButton, Progress, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'

/** Ranked row: light numeral, name, amount, and a thin line showing its share. */
const RankRow = ({ rank, title, amount, ratio, note, onPress }: { rank: number; title: string; amount: number; ratio: number; note?: string; onPress?: () => void }) => (
  <Tap onPress={onPress} disabled={!onPress} haptic="none" scaleTo={0.99} accessibilityLabel={title}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 }}>
      <Text variant="body" tone="secondary" style={{ width: 22, fontSize: 20, lineHeight: 24, fontFamily: fonts.text }}>
        {rank}
      </Text>
      <View style={{ flex: 1, gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <Text variant="subheading" numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </Text>
          <Money amount={amount} />
        </View>
        <Progress value={ratio} height={3} />
        {note ? (
          <Text variant="caption" tone="secondary">
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  </Tap>
)

export default function Insights() {
  const [month, setMonth] = useState(monthKey(Date.now()))
  const spend = useMonthSpend(month)
  const prev = useMonthSpend(shiftMonth(month, -1))
  const userStore = useUserStore()
  const budgets = userStore.useQuery(budgets$)
  const isCurrent = month === monthKey(Date.now())

  // compare against the same number of days last month
  const comparison = useMemo(() => {
    const days = isCurrent ? new Date().getDate() : monthRange(month).days
    const prevSoFar = prev.byDay.slice(0, days).reduce((s, v) => s + v, 0)
    if (prevSoFar === 0) return null
    return (spend.total - prevSoFar) / prevSoFar
  }, [spend.total, prev.byDay, isCurrent, month])

  const { days } = monthRange(month)
  const highlight = isCurrent ? new Date().getDate() - 1 : undefined
  const prevName = monthLabel(shiftMonth(month, -1)).split(' ')[0]
  const body =
    comparison === null
      ? 'Only your share of group bills counts.'
      : `${Math.abs(Math.round(comparison * 100))}% ${comparison > 0 ? 'more' : 'less'} than ${isCurrent ? 'this point in ' : ''}${prevName}`
  const maxCat = Math.max(1, ...spend.categories.map((c) => c.amount))
  const maxPlace = Math.max(1, ...spend.merchants.map(([, a]) => a))

  return (
    <Screen tabBar tone="peach" art="corner" artHeight={280}>
      <PageTitle right={<IconButton icon="search" label="All transactions" tone="solid" onPress={() => router.push('/transactions')} />}>Insights</PageTitle>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 4 }}>
        <IconButton icon="chevron-back" label="Previous month" onPress={() => setMonth(shiftMonth(month, -1))} size={36} tone="clear" />
        <Text variant="subheading" style={{ minWidth: 140, textAlign: 'center' }}>
          {monthLabel(month)}
        </Text>
        <View style={{ opacity: isCurrent ? 0.25 : 1 }}>
          <IconButton icon="chevron-forward" label="Next month" onPress={() => !isCurrent && setMonth(shiftMonth(month, 1))} size={36} tone="clear" />
        </View>
      </View>

      <View key={month} style={{ alignItems: 'center', marginTop: 44 }}>
        <Animated.View entering={rise(0, 48)}>
          <Text variant="title" tone="accent">
            You spent
          </Text>
        </Animated.View>
        <Animated.View entering={rise(1, 48)}>
          <Money amount={spend.total} variant="hero" tone="accent" count />
        </Animated.View>
        <Animated.View entering={fadeBody(800)}>
          <Text variant="body" tone="secondary" style={{ textAlign: 'center', marginTop: 4 }}>
            {body}
          </Text>
        </Animated.View>
      </View>

      {spend.total === 0 ? (
        <Empty
          title="Nothing yet"
          body="Connect your mail to import card and UPI spends, or add one by hand."
          action={<Button title="Add a spend" size="md" icon="add" onPress={() => router.push('/txn/new')} />}
        />
      ) : (
        <>
          <SectionHeader title="Day by day" />
          <Bars values={spend.byDay} height={88} highlight={highlight} labels={['1', String(Math.ceil(days / 2)), String(days)]} />

          <SectionHeader title="Where it went" />
          {spend.categories.map((c, i) => {
            const budget = budgets.find((b) => b.category === c.id)
            const note = budget ? (c.amount > budget.amount ? 'Over budget' : `${Math.round((c.amount / budget.amount) * 100)}% of budget`) : undefined
            return (
              <Animated.View key={c.id} entering={rise(i, 16, 200)}>
                {i > 0 ? <Divider inset={36} /> : null}
                <RankRow
                  rank={i + 1}
                  title={c.label}
                  amount={c.amount}
                  ratio={budget ? c.amount / budget.amount : c.amount / maxCat}
                  note={note}
                  onPress={() => router.push(`/transactions?category=${c.id}&month=${month}`)}
                />
              </Animated.View>
            )
          })}

          {spend.merchants.length ? (
            <>
              <SectionHeader title="Top places" />
              {spend.merchants.map(([name, amount], i) => (
                <View key={name}>
                  {i > 0 ? <Divider inset={36} /> : null}
                  <RankRow rank={i + 1} title={name} amount={amount} ratio={amount / maxPlace} />
                </View>
              ))}
            </>
          ) : null}
        </>
      )}

      <SectionHeader title="Budgets" action={budgets.length ? 'Edit' : undefined} onAction={() => router.push('/budgets')} />
      {budgets.length === 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Text variant="body" tone="secondary" style={{ flex: 1 }}>
            Set a monthly limit per category and watch it fill.
          </Text>
          <Button title="Set budgets" size="sm" variant="secondary" onPress={() => router.push('/budgets')} />
        </View>
      ) : (
        <View style={{ gap: 18 }}>
          {budgets.map((b) => {
            const c = categoryOf(b.category)
            const used = spend.categories.find((x) => x.id === b.category)?.amount ?? 0
            return (
              <View key={b.category} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <Text variant="bodyStrong">{c.label}</Text>
                  <Text variant="label" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                    <Money amount={used} variant="label" tone={used > b.amount ? 'accent' : 'primary'} /> of <Money amount={b.amount} variant="label" tone="secondary" />
                  </Text>
                </View>
                <Progress value={used / b.amount} color={used > b.amount ? undefined : '#FFFFFF'} />
              </View>
            )
          })}
        </View>
      )}
    </Screen>
  )
}
