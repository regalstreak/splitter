import { CATEGORIES, formatMoney, isSpendCategory, parseAmount, toDecimalString } from '@splitter/core'
import { userEvents } from '@splitter/schema'
import { useState } from 'react'
import { TextInput, View } from 'react-native'

import { monthKey } from '../../lib/dates.ts'
import { budgets$, useMonthSpend } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { fonts, radius, useTheme } from '../../theme/index.tsx'
import { Header, Screen, toast } from '../../ui/layout.tsx'
import { Divider, Progress, Text } from '../../ui/primitives.tsx'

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
    <Screen tone="coral" header={<Header title="Monthly budgets" />}>
      <Text variant="body" tone="secondary" style={{ marginBottom: 14 }}>
        Your share of group expenses counts too. Leave empty for no budget.
      </Text>
      <View>
        {CATEGORIES.filter((c) => isSpendCategory(c.id)).map((c, i) => {
          const b = budgets.find((x) => x.category === c.id)
          const used = spend.categories.find((x) => x.id === c.id)?.amount ?? 0
          return (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
                <View style={{ flex: 1, gap: 8 }}>
                  <Text variant="bodyStrong">{c.label}</Text>
                  {b ? <Progress value={used / b.amount} color={used > b.amount ? t.accent : '#FFFFFF'} height={3} /> : <Text variant="caption" tone="secondary">{used ? `${formatMoney(used)} this month` : 'No spend yet'}</Text>}
                </View>
                <TextInput
                  value={drafts[c.id] ?? (b ? toDecimalString(b.amount).replace(/\.00$/, '') : '')}
                  onChangeText={(v) => setDrafts({ ...drafts, [c.id]: v.replace(/[^0-9.]/g, '') })}
                  onEndEditing={() => commit(c.id)}
                  placeholder="No limit"
                  placeholderTextColor={t.textTertiary}
                  keyboardType="decimal-pad"
                  keyboardAppearance="dark"
                  style={{ width: 104, height: 40, borderRadius: radius.sm, backgroundColor: t.surface, color: t.text, textAlign: 'right', paddingHorizontal: 12, fontSize: 15, fontFamily: fonts.textBold, fontVariant: ['tabular-nums'] }}
                />
              </View>
            </View>
          )
        })}
      </View>
    </Screen>
  )
}
