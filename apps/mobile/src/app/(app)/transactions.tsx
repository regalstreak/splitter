import { categoryOf } from '@splitter/core'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { FlatList, ScrollView, View } from 'react-native'

import { DayHeader, FeedRow } from '../../features/rows.tsx'
import { monthRange, startOfDay } from '../../lib/dates.ts'
import { useFeed, type FeedItem } from '../../lib/spend.ts'
import { useTheme } from '../../theme/index.tsx'
import { Header } from '../../ui/layout.tsx'
import { Chip, Empty, IconButton, Input } from '../../ui/primitives.tsx'

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'spends', label: 'Spends' },
  { value: 'groups', label: 'Group bills' },
  { value: 'in', label: 'Money in' },
] as const

type Row = { kind: 'day'; at: number; key: string } | { kind: 'item'; item: FeedItem; key: string }

export default function Transactions() {
  const t = useTheme()
  const params = useLocalSearchParams<{ category?: string; month?: string }>()
  const feed = useFeed()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all')

  const rows = useMemo(() => {
    const range = params.month ? monthRange(params.month) : null
    const query = q.trim().toLowerCase()
    const list = feed.filter((x) => {
      if (params.category && (x.category !== params.category || !x.counts)) return false
      if (range && (x.at < range.start || x.at >= range.end)) return false
      if (filter === 'spends' && !x.counts) return false
      if (filter === 'groups' && x.kind !== 'share') return false
      if (filter === 'in' && !x.credit) return false
      if (query) {
        const hay = `${x.title} ${x.txn?.accountLabel ?? ''} ${x.txn?.note ?? ''} ${x.share?.groupName ?? ''} ${categoryOf(x.category).label}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })
    const out: Row[] = []
    let lastDay = -1
    for (const item of list) {
      const d = startOfDay(item.at)
      if (d !== lastDay) out.push({ kind: 'day', at: d, key: `d${d}` })
      lastDay = d
      out.push({ kind: 'item', item, key: item.key })
    }
    return out
  }, [feed, q, filter, params.category, params.month])

  const title = params.category ? categoryOf(params.category).label : 'Transactions'

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={title} right={<IconButton icon="add" label="Add spend" onPress={() => router.push('/txn/new')} />} />
      <View style={{ paddingHorizontal: 20, gap: 12, paddingBottom: 6 }}>
        <Input testID="txn-search" placeholder="Search places, groups, cards" value={q} onChangeText={setQ} clearButtonMode="while-editing" style={{ height: 46 }} />
        {params.category ? null : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {FILTERS.map((f) => (
              <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />
            ))}
          </ScrollView>
        )}
      </View>
      <FlatList
        data={rows}
        keyExtractor={(i) => i.key}
        initialNumToRender={20}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 60 }}
        ListEmptyComponent={<Empty title="Nothing here" body={q ? 'Try a different search.' : 'Connect your mail or add a spend by hand.'} />}
        renderItem={({ item }) => (item.kind === 'day' ? <DayHeader at={item.at} /> : <FeedRow item={item.item} />)}
      />
    </View>
  )
}
