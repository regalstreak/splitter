import { CATEGORIES, formatMoney, isSpendCategory, parseAmount, toDecimalString } from '@splitter/core'
import { userEvents } from '@splitter/schema'
import { useState } from 'react'
import { TextInput, View } from 'react-native'

import { monthKey } from '../../lib/dates.ts'
import { budgets$, useMonthSpend } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { radius, useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { Card, Divider, IconBubble, Progress, Text } from '../../ui/primitives.tsx'

export default function Budgets() {
  const t = useTheme()
  const userStore = useUserStore()
  const budgets = userStore.useQuery(budgets$)
  const spend = useMonthSpend(monthKey(Date.now()))
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const commit = (category: string) => {
    const raw = drafts[category]
    if (raw === undefined) return
    const amount = parseAmount(raw)
    if (!raw.trim() || !amount) userStore.commit(userEvents.budgetRemoved({ category }))
    else userStore.commit(userEvents.budgetSet({ category, amount, at: Date.now() }))
    toast(amount ? `Budget set · ${formatMoney(amount)}/month` : 'Budget removed')
  }

  return (
    <Screen header={<Header title="Monthly budgets" />}>
      <Text variant="label" tone="secondary" style={{ marginBottom: 14 }}>
        Your share of group expenses counts too. Leave empty for no budget.
      </Text>
      <Card style={{ paddingVertical: 4 }}>
        {CATEGORIES.filter((c) => isSpendCategory(c.id)).map((c, i) => {
          const b = budgets.find((x) => x.category === c.id)
          const used = spend.categories.find((x) => x.id === c.id)?.amount ?? 0
          return (
            <View key={c.id}>
              {i > 0 ? <Divider inset={56} /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 }}>
                <IconBubble emoji={c.emoji} color={c.color} size={40} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text variant="bodyStrong">{c.label}</Text>
                  {b ? <Progress value={used / b.amount} color={used > b.amount ? t.negative : c.color} height={5} /> : <Text variant="caption" tone="tertiary">{used ? `${formatMoney(used)} this month` : 'No spend yet'}</Text>}
                </View>
                <TextInput
                  value={drafts[c.id] ?? (b ? toDecimalString(b.amount).replace(/\.00$/, '') : '')}
                  onChangeText={(v) => setDrafts({ ...drafts, [c.id]: v.replace(/[^0-9.]/g, '') })}
                  onEndEditing={() => commit(c.id)}
                  placeholder="₹ —"
                  placeholderTextColor={t.textTertiary}
                  keyboardType="decimal-pad"
                  keyboardAppearance={t.scheme}
                  style={{ width: 96, height: 40, borderRadius: radius.sm, backgroundColor: t.surface2, color: t.text, textAlign: 'right', paddingHorizontal: 12, fontSize: 16, fontVariant: ['tabular-nums'] }}
                />
              </View>
            </View>
          )
        })}
      </Card>
    </Screen>
  )
}
