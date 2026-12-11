import { categoryOf } from '@splitter/core'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { FlashList } from '@shopify/flash-list'
import { ScrollView, View } from 'react-native'

import { DayHeader, FeedRow } from '../../features/rows.tsx'
import { monthKey, monthLabel, monthRange, shiftMonth, startOfDay } from '../../lib/dates.ts'
import { useFeedList, type FeedItem } from '../../lib/spend.ts'
import { useTheme } from '../../theme/index.tsx'
import { Header, usePageLayout } from '../../ui/layout.tsx'
import { Chip, Empty, IconButton, Input } from '../../ui/primitives.tsx'
import { RangePicker, rangeLabel } from '../../ui/rangePicker.tsx'

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'spends', label: 'Spends' },
  { value: 'groups', label: 'Group bills' },
  { value: 'in', label: 'Money in' },
] as const

type Range = { key: string; label: string; start: number; end: number }

/** Preset timeframes. Computed on render so "this month" is always right. */
const presets = (): Range[] => {
  const now = Date.now()
  const m = monthKey(now)
  const year = new Date().getFullYear()
  const r = (key: string, label: string, start: number, end: number) => ({ key, label, start, end })
  return [
    r('this', 'This month', monthRange(m).start, Infinity),
    r('last', 'Last month', monthRange(shiftMonth(m, -1)).start, monthRange(m).start),
    r('3m', 'Last 3 months', monthRange(shiftMonth(m, -2)).start, Infinity),
    r('year', String(year), new Date(year, 0, 1).getTime(), Infinity),
  ]
}

/** Everything a typed search can match: place, card, note, group, category, date and amount. */
const haystack = (x: FeedItem) => {
  const d = new Date(x.at)
  const date = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  const month = d.toLocaleDateString('en-IN', { month: 'long' })
  const amount = (x.amount / 100).toFixed(2).replace(/\.00$/, '')
  return `${x.title} ${x.txn?.accountLabel ?? ''} ${x.txn?.note ?? ''} ${x.share?.groupName ?? ''} ${categoryOf(x.category).label} ${date} ${month} ${amount}`.toLowerCase()
}

type Row = { kind: 'day'; at: number; key: string } | { kind: 'item'; item: FeedItem; key: string }

export default function Transactions() {
  const t = useTheme()
  const params = useLocalSearchParams<{ category?: string; month?: string }>()
  const [q, setQ] = useState('')
  // search runs against the database as you type, a moment after the last key
  const [query, setQuery] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim().toLowerCase().replace(/[₹,]/g, '')), 180)
    return () => clearTimeout(t)
  }, [q])
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all')
  const ranges = useMemo(() => {
    const list = presets()
    // opened from Home on a past month: offer that month as its own option
    if (params.month && params.month !== monthKey(Date.now()) && params.month !== shiftMonth(monthKey(Date.now()), -1)) {
      const { start, end } = monthRange(params.month)
      list.unshift({ key: params.month, label: monthLabel(params.month), start, end })
    }
    return list
  }, [params.month])
  const initialRange = params.month
    ? (ranges.find((r) => r.key === params.month) ?? ranges.find((r) => r.key === (params.month === monthKey(Date.now()) ? 'this' : 'last')) ?? null)
    : null
  const [range, setRange] = useState<Range | null>(initialRange)
  const [picking, setPicking] = useState(false)
  const custom = range?.key === 'custom' ? range : null

  // read page by page: the time range narrows the index scan, the rest is checked per row
  const feed = useFeedList(`${params.category ?? ''}|${range?.start ?? ''}-${range?.end ?? ''}|${filter}|${query}`, {
    from: range && Number.isFinite(range.start) ? range.start : undefined,
    to: range && Number.isFinite(range.end) ? range.end : undefined,
    match: (x) => {
      if (params.category && (x.category !== params.category || !x.counts)) return false
      if (filter === 'spends' && !x.counts) return false
      if (filter === 'groups' && x.kind !== 'share') return false
      if (filter === 'in' && !x.credit) return false
      if (query && !query.split(/\s+/).every((w) => haystack(x).includes(w))) return false
      return true
    },
  })

  const rows = useMemo(() => {
    const list = feed.items
    const out: Row[] = []
    let lastDay = -1
    for (const item of list) {
      const d = startOfDay(item.at)
      if (d !== lastDay) out.push({ kind: 'day', at: d, key: `d${d}` })
      lastDay = d
      out.push({ kind: 'item', item, key: item.key })
    }
    return out
  }, [feed.items])

  const page = usePageLayout('wide')
  const title = params.category ? categoryOf(params.category).label : 'Transactions'

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }} onLayout={page.onLayout}>
      <Header title={title} right={<IconButton icon="add" label="Add spend" onPress={() => router.push('/txn/new')} />} />
      <View style={{ paddingHorizontal: page.pad, gap: 12, paddingBottom: 6 }}>
        <Input testID="txn-search" placeholder="Place, group, card, date or amount" value={q} onChangeText={setQ} clearButtonMode="while-editing" style={{ height: 46 }} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <Chip label="Any time" icon="calendar-outline" selected={!range} onPress={() => setRange(null)} />
          <Chip label={custom ? custom.label : 'Custom'} icon={custom ? undefined : 'options-outline'} selected={Boolean(custom)} onPress={() => setPicking(true)} />
          {ranges.map((r) => (
            <Chip key={r.key} label={r.label} selected={range?.key === r.key} onPress={() => setRange(r)} />
          ))}
        </ScrollView>
        {params.category ? null : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {FILTERS.map((f) => (
              <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />
            ))}
          </ScrollView>
        )}
      </View>
      <FlashList
        data={rows}
        keyExtractor={(i) => i.key}
        getItemType={(i) => i.kind}
        contentContainerStyle={{ paddingHorizontal: page.pad, paddingBottom: 60 }}
        onEndReached={feed.loadMore}
        onEndReachedThreshold={0.6}
        ListEmptyComponent={feed.loading ? null : <Empty title="Nothing here" body={q ? 'Try a different search.' : 'Forward your bank alerts or add a spend by hand.'} />}
        renderItem={({ item }) => (item.kind === 'day' ? <DayHeader at={item.at} /> : <FeedRow item={item.item} />)}
      />
      <RangePicker
        visible={picking}
        initial={range}
        onClose={() => setPicking(false)}
        onApply={(start, end) => {
          setRange({ key: 'custom', label: rangeLabel(start, end), start, end })
          setPicking(false)
        }}
      />
    </View>
  )
}
