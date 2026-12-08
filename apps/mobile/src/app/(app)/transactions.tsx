import { categoryOf } from '@splitter/core'
import type { Txn } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { FlatList, ScrollView, View } from 'react-native'

import { DayHeader, TxnRow } from '../../features/rows.tsx'
import { setTxnStatus } from '../../lib/actions.ts'
import { monthRange, startOfDay } from '../../lib/dates.ts'
import { allTxns$ } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { useTheme } from '../../theme/index.tsx'
import { Header, toast } from '../../ui/layout.tsx'
import { Chip, Empty, IconButton, Input } from '../../ui/primitives.tsx'

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'new', label: 'To review' },
  { value: 'split', label: 'Split' },
  { value: 'personal', label: 'Personal' },
  { value: 'credit', label: 'Money in' },
] as const

type Item = { kind: 'day'; at: number; key: string } | { kind: 'txn'; txn: Txn; key: string }

export default function Transactions() {
  const t = useTheme()
  const params = useLocalSearchParams<{ category?: string; month?: string }>()
  const userStore = useUserStore()
  const txns = userStore.useQuery(allTxns$)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all')

  const items = useMemo(() => {
    const range = params.month ? monthRange(params.month) : null
    const query = q.trim().toLowerCase()
    const list = txns.filter((x) => {
      if (params.category && x.category !== params.category) return false
      if (range && (x.occurredAt < range.start || x.occurredAt >= range.end)) return false
      if (filter === 'credit' && x.direction !== 'credit') return false
      if (filter !== 'all' && filter !== 'credit' && x.status !== filter) return false
      if (query && !`${x.merchant} ${x.accountLabel} ${x.note ?? ''}`.toLowerCase().includes(query)) return false
      return true
    })
    const out: Item[] = []
    let lastDay = -1
    for (const txn of list) {
      const d = startOfDay(txn.occurredAt)
      if (d !== lastDay) out.push({ kind: 'day', at: d, key: `d${d}` })
      lastDay = d
      out.push({ kind: 'txn', txn, key: txn.id })
    }
    return out
  }, [txns, q, filter, params.category, params.month])

  const title = params.category ? categoryOf(params.category).label : 'Transactions'

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={title} right={<IconButton icon="add" label="Add spend" onPress={() => router.push('/txn/new')} />} />
      <View style={{ paddingHorizontal: 20, gap: 12, paddingBottom: 6 }}>
        <Input placeholder="Search merchants, cards, notes" value={q} onChangeText={setQ} clearButtonMode="while-editing" style={{ height: 46 }} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {FILTERS.map((f) => (
            <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 60 }}
        ListEmptyComponent={<Empty emoji="🔎" title="No transactions" body={q ? 'Try a different search.' : 'Connect your mail or add a spend manually.'} />}
        renderItem={({ item }) =>
          item.kind === 'day' ? (
            <DayHeader at={item.at} />
          ) : (
            <TxnRow
              txn={item.txn}
              onSplit={item.txn.status === 'new' && item.txn.direction === 'debit' ? () => router.push(`/expense/new?txnId=${item.txn.id}`) : undefined}
              onPersonal={
                item.txn.status === 'new' && item.txn.direction === 'debit'
                  ? () => {
                      setTxnStatus(userStore, item.txn.id, 'personal')
                      toast(`${item.txn.merchant} marked personal`)
                    }
                  : undefined
              }
            />
          )
        }
      />
    </View>
  )
}
