import { categoryOf, formatMoney } from '@splitter/core'
import { splitsOf } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { Suspense, useMemo } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { deleteExpense } from '../../../../lib/actions.ts'
import { dayLabel, time } from '../../../../lib/dates.ts'
import { useGroupSummary } from '../../../../lib/hub.tsx'
import { useGroupStore } from '../../../../lib/stores.ts'
import { useGroupSmall } from '../../../../lib/data.ts'
import { useExpense } from '../../../../lib/queries.ts'
import { useTheme } from '../../../../theme/index.tsx'
import { Header, Money, Screen, toast } from '../../../../ui/layout.tsx'
import { rise } from '../../../../ui/motion.ts'
import { Avatar, Badge, Button, Divider, SectionHeader, Text } from '../../../../ui/primitives.tsx'

export default function ExpenseDetailScreen() {
  const { groupId, id } = useLocalSearchParams<{ groupId: string; id: string }>()
  return (
    <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} color="#8FB6FF" />}>
      <ExpenseDetail groupId={groupId!} id={id!} />
    </Suspense>
  )
}

const ExpenseDetail = ({ groupId, id }: { groupId: string; id: string }) => {
  const t = useTheme()
  const store = useGroupStore(groupId)
  const summary = useGroupSummary(groupId)
  const { info } = useGroupSmall(groupId)
  const found = useExpense(groupId, id)
  const expense = found ?? undefined
  const splits = useMemo(() => (expense ? splitsOf([expense]) : []), [expense])
  const me = summary?.myMemberId
  const members = summary?.members ?? []
  const nameOf = (mid: string) => (mid === me ? 'You' : (members.find((m) => m.id === mid)?.name ?? 'Someone'))

  if (found === undefined) return <Screen header={<Header />}>{null}</Screen>
  if (!expense) return <Screen header={<Header />}><Text tone="secondary">This expense no longer exists.</Text></Screen>
  const cat = categoryOf(expense.category)
  const payers = splits.filter((s) => s.role === 'payer')
  const shares = splits.filter((s) => s.role === 'share').sort((a, b) => b.amount - a.amount)
  const deleted = expense.deletedAt !== null
  // Same rule the server enforces: the creator, anyone in the expense, or the group creator.
  const groupCreator = info?.createdBy
  const canChange = Boolean(me) && (expense.createdBy === me || splits.some((x) => x.memberId === me) || groupCreator === me)

  return (
    <Screen
      header={
        <Header
          title=""
          right={!deleted && canChange ? <Button title="Edit" size="sm" variant="secondary" onPress={() => router.push(`/expense/new?groupId=${groupId}&expenseId=${id}`)} /> : undefined}
        />
      }
      art="flow"
      artHeight={320}
    >
      <Animated.View entering={rise(0, 48)} style={{ alignItems: 'center', gap: 4, marginTop: 56, marginBottom: 8 }}>
        <Text variant="eyebrow" tone="accent">
          {cat.label}
        </Text>
        <Text variant="title" style={{ textAlign: 'center' }}>
          {expense.description}
        </Text>
        <Money amount={expense.amount} currency={expense.currency} variant="hero" tone="accent" />
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          {dayLabel(expense.spentAt)}, {time(expense.spentAt)} · added by {nameOf(expense.createdBy).replace(/^You$/, 'you')}
        </Text>
        {expense.sourceTxnId || deleted ? (
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
            {expense.sourceTxnId ? <Badge label="From a bank alert" /> : null}
            {deleted ? <Badge label="Deleted" tone="accent" /> : null}
          </View>
        ) : null}
      </Animated.View>

      <SectionHeader title="Paid by" />
      <View>
        {payers.map((p, i) => (
          <View key={p.id}>
            {i > 0 ? <Divider inset={50} /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
              <Avatar name={members.find((m) => m.id === p.memberId)?.name ?? "?"} size={36} />
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {nameOf(p.memberId)}
              </Text>
              <Money amount={p.amount} currency={expense.currency} />
            </View>
          </View>
        ))}
      </View>

      <SectionHeader title={`Split ${expense.splitType === 'equal' ? 'equally' : `by ${expense.splitType}`}`} />
      <View>
        {shares.map((s, i) => (
          <View key={s.id}>
            {i > 0 ? <Divider inset={50} /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
              <Avatar name={members.find((m) => m.id === s.memberId)?.name ?? "?"} size={36} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{nameOf(s.memberId)}</Text>
                {s.weight !== null ? (
                  <Text variant="caption" tone="secondary">
                    {expense.splitType === 'percent' ? `${s.weight}%` : `${s.weight} share${s.weight === 1 ? '' : 's'}`}
                  </Text>
                ) : null}
              </View>
              <Money amount={s.amount} currency={expense.currency} tone={s.memberId === me ? 'accent' : 'primary'} />
            </View>
          </View>
        ))}
      </View>

      {expense.updatedAt !== expense.createdAt ? (
        <Text variant="caption" tone="tertiary" style={{ marginTop: 14, textAlign: 'center' }}>
          Last edited by {nameOf(expense.updatedBy)} · {dayLabel(expense.updatedAt)}
        </Text>
      ) : null}

      {!deleted && canChange && me ? (
        <View style={{ marginTop: 28 }}>
          <Button
            title="Delete expense"
            variant="danger"
            onPress={() =>
              Alert.alert('Delete this expense?', `${expense.description} · ${formatMoney(expense.amount, expense.currency)}`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () => {
                    deleteExpense(store, me, id)
                    toast('Expense deleted')
                    router.back()
                  },
                },
              ])
            }
          />
        </View>
      ) : null}
      <View style={{ height: 1, backgroundColor: t.bg }} />
    </Screen>
  )
}
