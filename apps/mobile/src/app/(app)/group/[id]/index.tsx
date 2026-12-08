import { Ionicons } from '@expo/vector-icons'
import { queryDb } from '@livestore/livestore'
import { categoryOf, formatMoney } from '@splitter/core'
import { groupTables } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { Suspense, useMemo, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated'

import { ActivityRow } from '../../../../features/rows.tsx'
import { shareInvite } from '../../../../features/invite.ts'
import { monthKey, monthLabel, shortDate } from '../../../../lib/dates.ts'
import { useGroupSummary } from '../../../../lib/hub.tsx'
import { useGroupStore } from '../../../../lib/stores.ts'
import { useTheme } from '../../../../theme/index.tsx'
import { Header, Money, Screen } from '../../../../ui/layout.tsx'
import { Avatar, AvatarStack, Button, Card, Divider, Empty, IconBubble, IconButton, Segmented, Tap, Text } from '../../../../ui/primitives.tsx'

const expenses$ = queryDb(groupTables.expenses.where({ deletedAt: null }).orderBy('spentAt', 'desc'), { label: 'groupExpenses' })
const splits$ = queryDb(groupTables.splits, { label: 'groupSplits' })
const settlements$ = queryDb(groupTables.settlements.where({ deletedAt: null }).orderBy('settledAt', 'desc'), { label: 'groupSettlements' })

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} />}>
      <GroupDetail id={id!} />
    </Suspense>
  )
}

const GroupDetail = ({ id }: { id: string }) => {
  const t = useTheme()
  const store = useGroupStore(id)
  const summary = useGroupSummary(id)
  const expenses = store.useQuery(expenses$)
  const splits = store.useQuery(splits$)
  const settlements = store.useQuery(settlements$)
  const [tab, setTab] = useState<'expenses' | 'balances' | 'activity'>('expenses')

  const members = summary?.members ?? []
  const me = summary?.myMemberId ?? null
  const currency = summary?.currency ?? 'INR'
  const nameOf = (mid: string) => (mid === me ? 'You' : (members.find((m) => m.id === mid)?.name ?? 'Someone'))

  const byExpense = useMemo(() => {
    const map = new Map<string, { payers: { memberId: string; amount: number }[]; myShare: number }>()
    for (const s of splits) {
      const e = map.get(s.expenseId) ?? { payers: [], myShare: 0 }
      if (s.role === 'payer') e.payers.push({ memberId: s.memberId, amount: s.amount })
      else if (s.memberId === me) e.myShare = s.amount
      map.set(s.expenseId, e)
    }
    return map
  }, [splits, me])

  const feed = useMemo(() => {
    const items = [
      ...expenses.map((e) => ({ kind: 'expense' as const, at: e.spentAt, e })),
      ...settlements.map((s) => ({ kind: 'settlement' as const, at: s.settledAt, s })),
    ].sort((a, b) => b.at - a.at)
    const out: ({ kind: 'month'; key: string } | (typeof items)[number])[] = []
    let last = ''
    for (const it of items) {
      const m = monthKey(it.at)
      if (m !== last) out.push({ kind: 'month', key: m })
      last = m
      out.push(it)
    }
    return out
  }, [expenses, settlements])

  if (!summary) return <Header title="" />

  return (
    <Screen
      header={
        <Header
          title=""
          right={<IconButton icon="settings-outline" label="Group settings" testID="group-settings" onPress={() => router.push(`/group/${id}/settings`)} />}
        />
      }
    >
      <Animated.View entering={FadeIn} style={{ alignItems: 'center', gap: 10 }}>
        <Avatar name={summary.name} emoji={summary.emoji} size={76} />
        <Text variant="title" style={{ textAlign: 'center' }}>
          {summary.name}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AvatarStack names={members.filter((m) => !m.removedAt).map((m) => m.name)} size={22} max={6} />
          <Text variant="caption" tone="secondary">
            {members.filter((m) => !m.removedAt).length} people · {formatMoney(summary.totalSpend, currency, { compact: true })} total
          </Text>
        </View>
      </Animated.View>

      <Card style={{ marginTop: 20, alignItems: 'center', gap: 6, backgroundColor: summary.myNet > 0 ? t.positiveSoft : summary.myNet < 0 ? t.negativeSoft : t.surface }}>
        <Text variant="label" tone="secondary">
          {summary.myNet === 0 ? 'You are settled up' : summary.myNet > 0 ? 'You are owed' : 'You owe'}
        </Text>
        <Money amount={Math.abs(summary.myNet)} currency={currency} variant="display" style={{ color: summary.myNet > 0 ? t.positive : summary.myNet < 0 ? t.negative : t.text }} />
      </Card>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <Button testID="group-add-expense" title="Add" icon="add" size="md" style={{ flex: 1, paddingHorizontal: 8 }} onPress={() => router.push(`/expense/new?groupId=${id}`)} />
        <Button testID="group-settle" title="Settle" icon="swap-horizontal" size="md" variant="secondary" style={{ flex: 1, paddingHorizontal: 8 }} onPress={() => router.push(`/group/${id}/settle`)} />
        <Button testID="group-invite" title="Invite" icon="person-add" size="md" variant="secondary" style={{ flex: 1, paddingHorizontal: 8 }} onPress={() => shareInvite(id, summary.name)} />
      </View>

      <View style={{ marginTop: 22, marginBottom: 6 }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'expenses', label: 'Expenses' },
            { value: 'balances', label: 'Balances' },
            { value: 'activity', label: 'Activity' },
          ]}
        />
      </View>

      {tab === 'expenses' ? (
        feed.length === 0 ? (
          <Empty emoji="🧾" title="No expenses yet" body="Add the first one — or split a card transaction from your review queue." />
        ) : (
          feed.map((it, i) => {
            if (it.kind === 'month')
              return (
                <Text key={it.key} variant="overline" tone="tertiary" style={{ marginTop: 18, marginBottom: 4 }}>
                  {monthLabel(it.key)}
                </Text>
              )
            if (it.kind === 'settlement') {
              const s = it.s
              return (
                <Animated.View key={s.id} entering={FadeInDown.delay(Math.min(i, 10) * 25)}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 }}>
                    <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="swap-horizontal" size={20} color={t.positive} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text variant="label">
                        {nameOf(s.fromMember)} paid {nameOf(s.toMember)}
                      </Text>
                      <Text variant="caption" tone="tertiary">
                        {shortDate(s.settledAt)} · {s.method.toUpperCase()}
                      </Text>
                    </View>
                    <Money amount={s.amount} currency={s.currency} tone="secondary" />
                  </View>
                </Animated.View>
              )
            }
            const e = it.e
            const info = byExpense.get(e.id)
            const cat = categoryOf(e.category)
            const iPaid = info?.payers.find((p) => p.memberId === me)?.amount ?? 0
            const net = iPaid - (info?.myShare ?? 0)
            const payerNames = (info?.payers ?? []).map((p) => nameOf(p.memberId)).join(', ')
            return (
              <Animated.View key={e.id} entering={FadeInDown.delay(Math.min(i, 10) * 25)}>
                <Tap testID={`expense-${e.description}`} onPress={() => router.push(`/expense/${id}/${e.id}`)} haptic="none" scaleTo={0.985} accessibilityLabel={e.description}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 }}>
                    <IconBubble emoji={cat.emoji} color={cat.color} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {e.description}
                      </Text>
                      <Text variant="caption" tone="tertiary" numberOfLines={1}>
                        {payerNames} paid {formatMoney(e.amount, e.currency)} · {shortDate(e.spentAt)}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      {net === 0 ? (
                        <Text variant="caption" tone="tertiary">
                          not involved
                        </Text>
                      ) : (
                        <>
                          <Text variant="caption" tone={net > 0 ? 'positive' : 'negative'}>
                            {net > 0 ? 'you lent' : 'you borrowed'}
                          </Text>
                          <Money amount={Math.abs(net)} currency={e.currency} style={{ color: net > 0 ? t.positive : t.negative }} />
                        </>
                      )}
                    </View>
                  </View>
                </Tap>
              </Animated.View>
            )
          })
        )
      ) : null}

      {tab === 'balances' ? (
        <View style={{ gap: 12, marginTop: 10 }}>
          <Card style={{ paddingVertical: 4 }}>
            {members
              .filter((m) => !m.removedAt || (summary.withMe[m.id] ?? 0) !== 0)
              .map((m, i) => {
                const net = summary.debts.reduce((s, d) => s + (d.to === m.id ? d.amount : d.from === m.id ? -d.amount : 0), 0)
                return (
                  <View key={m.id}>
                    {i > 0 ? <Divider inset={52} /> : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
                      <Avatar name={m.name} size={38} />
                      <View style={{ flex: 1 }}>
                        <Text variant="bodyStrong">{nameOf(m.id)}</Text>
                        {m.userId ? null : (
                          <Text variant="caption" tone="tertiary">
                            not on Splitter yet
                          </Text>
                        )}
                      </View>
                      <Text variant="label" tone={net > 0 ? 'positive' : net < 0 ? 'negative' : 'tertiary'} style={{ fontVariant: ['tabular-nums'] }}>
                        {net === 0 ? 'settled' : `${net > 0 ? 'gets back' : 'owes'} ${formatMoney(Math.abs(net), currency)}`}
                      </Text>
                    </View>
                  </View>
                )
              })}
          </Card>
          <Text variant="overline" tone="tertiary" style={{ marginTop: 8 }}>
            {summary.simplify ? 'Suggested payments (simplified)' : 'Who owes whom'}
          </Text>
          {summary.debts.length === 0 ? (
            <Empty emoji="🎉" title="All settled up" />
          ) : (
            summary.debts.map((d) => {
              const mine = d.from === me || d.to === me
              return (
                <Card key={`${d.from}-${d.to}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderColor: mine ? t.borderStrong : t.border }}>
                  <Avatar name={members.find((m) => m.id === d.from)?.name ?? '?'} size={34} />
                  <Ionicons name="arrow-forward" size={16} color={t.textTertiary} />
                  <Avatar name={members.find((m) => m.id === d.to)?.name ?? '?'} size={34} />
                  <View style={{ flex: 1 }}>
                    <Text variant="label" numberOfLines={1}>
                      {nameOf(d.from)} → {nameOf(d.to)}
                    </Text>
                    <Money amount={d.amount} currency={currency} variant="bodyStrong" />
                  </View>
                  {mine ? <Button title="Settle" size="sm" onPress={() => router.push(`/group/${id}/settle?from=${d.from}&to=${d.to}&amount=${d.amount}`)} /> : null}
                </Card>
              )
            })
          )}
        </View>
      ) : null}

      {tab === 'activity' ? (
        <View style={{ marginTop: 6 }}>
          {summary.activity.map((a) => (
            <ActivityRow key={a.id} a={a} members={members} myMemberId={me} currency={currency} />
          ))}
        </View>
      ) : null}

    </Screen>
  )
}
