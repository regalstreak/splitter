import { Ionicons } from '@expo/vector-icons'
import { categoryOf } from '@splitter/core'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'

import { monthKey, monthLabel, monthRange, shiftMonth } from '../../../lib/dates.ts'
import { budgets$, useMonthSpend } from '../../../lib/spend.ts'
import { useUserStore } from '../../../lib/stores.ts'
import { useTheme } from '../../../theme/index.tsx'
import { Bars, Donut } from '../../../ui/charts.tsx'
import { Money, Screen } from '../../../ui/layout.tsx'
import { Button, Card, Divider, Empty, IconBubble, IconButton, Progress, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'

export default function Spend() {
  const t = useTheme()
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

  return (
    <Screen tabBar>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Text variant="title">Spend</Text>
        <IconButton icon="list" label="All transactions" onPress={() => router.push('/transactions')} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <IconButton icon="chevron-back" label="Previous month" onPress={() => setMonth(shiftMonth(month, -1))} size={34} tone="clear" />
        <Text variant="subheading">{monthLabel(month)}</Text>
        <IconButton icon="chevron-forward" label="Next month" onPress={() => !isCurrent && setMonth(shiftMonth(month, 1))} size={34} tone="clear" />
      </View>

      <Animated.View key={month} entering={FadeIn.duration(250)} style={{ alignItems: 'center', marginTop: 8 }}>
        <Donut
          size={232}
          stroke={20}
          slices={spend.categories.map((c) => ({ key: c.id, value: c.amount, color: c.color }))}
          center={
            <View style={{ alignItems: 'center', gap: 4 }}>
              <Text variant="caption" tone="secondary">
                You spent
              </Text>
              <Money amount={spend.total} variant="title" />
              {comparison !== null ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Ionicons name={comparison > 0 ? 'trending-up' : 'trending-down'} size={14} color={comparison > 0 ? t.negative : t.positive} />
                  <Text variant="caption" tone={comparison > 0 ? 'negative' : 'positive'}>
                    {Math.abs(Math.round(comparison * 100))}% vs last month
                  </Text>
                </View>
              ) : null}
            </View>
          }
        />
      </Animated.View>

      {spend.total === 0 ? (
        <Card style={{ marginTop: 20 }}>
          <Empty emoji="🧾" title="Nothing yet this month" body="Connect your mail to import card & UPI spends automatically, or add one by hand." action={<Button title="Add a spend" size="md" icon="add" onPress={() => router.push('/txn/new')} />} />
        </Card>
      ) : (
        <>
          <SectionHeader title="Daily" />
          <Card>
            <Bars values={spend.byDay} height={96} highlight={highlight} labels={['1', String(Math.ceil(days / 2)), String(days)]} />
          </Card>

          <SectionHeader title="Categories" />
          <Card style={{ paddingVertical: 4 }}>
            {spend.categories.map((c, i) => {
              const budget = budgets.find((b) => b.category === c.id)
              return (
                <View key={c.id}>
                  {i > 0 ? <Divider inset={56} /> : null}
                  <Tap onPress={() => router.push(`/transactions?category=${c.id}&month=${month}`)} haptic="none" scaleTo={0.99} accessibilityLabel={c.label}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
                      <IconBubble emoji={c.emoji} color={c.color} />
                      <View style={{ flex: 1, gap: 6 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text variant="bodyStrong">{c.label}</Text>
                          <Money amount={c.amount} />
                        </View>
                        <Progress value={budget ? c.amount / budget.amount : c.amount / spend.total} color={budget && c.amount > budget.amount ? t.negative : c.color} height={6} />
                        {budget ? (
                          <Text variant="caption" tone={c.amount > budget.amount ? 'negative' : 'tertiary'}>
                            {c.amount > budget.amount ? 'Over budget' : `${Math.round((c.amount / budget.amount) * 100)}% of budget`}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </Tap>
                </View>
              )
            })}
          </Card>

          <SectionHeader title="Top places" />
          <Card style={{ paddingVertical: 4 }}>
            {spend.merchants.map(([name, amount], i) => {
              const item = spend.items.find((x) => x.title === name)
              const cat = categoryOf(item?.category)
              return (
                <View key={name}>
                  {i > 0 ? <Divider inset={56} /> : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
                    <IconBubble emoji={cat.emoji} color={cat.color} />
                    <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                      {name}
                    </Text>
                    <Money amount={amount} />
                  </View>
                </View>
              )
            })}
          </Card>
        </>
      )}

      <SectionHeader title="Budgets" action="Edit" onAction={() => router.push('/budgets')} />
      {budgets.length === 0 ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <IconBubble emoji="🎯" />
            <Text variant="label" tone="secondary" style={{ flex: 1 }}>
              Set monthly limits per category and see them fill up.
            </Text>
            <Button title="Set" size="sm" variant="secondary" onPress={() => router.push('/budgets')} />
          </View>
        </Card>
      ) : (
        <Card style={{ gap: 16 }}>
          {budgets.map((b) => {
            const c = categoryOf(b.category)
            const used = spend.categories.find((x) => x.id === b.category)?.amount ?? 0
            return (
              <View key={b.category} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text variant="label">
                    {c.emoji} {c.label}
                  </Text>
                  <Text variant="label" tone={used > b.amount ? 'negative' : 'secondary'} style={{ fontVariant: ['tabular-nums'] }}>
                    <Money amount={used} variant="label" /> / <Money amount={b.amount} variant="label" tone="secondary" />
                  </Text>
                </View>
                <Progress value={used / b.amount} color={used > b.amount ? t.negative : used > b.amount * 0.8 ? t.warning : t.accent} />
              </View>
            )
          })}
        </Card>
      )}
    </Screen>
  )
}
