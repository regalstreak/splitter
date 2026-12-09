import { Ionicons } from '@expo/vector-icons'
import { categoryOf, formatMoney } from '@splitter/core'
import type { GroupActivity, GroupMember } from '@splitter/schema'
import { router } from 'expo-router'
import { View } from 'react-native'
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable'
import { memo, useRef } from 'react'
import * as Haptics from 'expo-haptics'

import { dayLabel, relative, time } from '../lib/dates.ts'
import { usePrefs } from '../lib/prefs.ts'
import { canSplit, type FeedItem } from '../lib/spend.ts'
import { GroupCover } from '../ui/art.tsx'
import { fonts, radius, useTheme } from '../theme/index.tsx'
import { Money } from '../ui/layout.tsx'
import { Avatar, Tap, Text, Tile } from '../ui/primitives.tsx'

/** Where a feed row goes when tapped: a bank transaction's detail, or straight into editing a group bill. */
export const openFeedItem = (item: FeedItem) => {
  if (item.share) router.push(`/expense/new?groupId=${item.share.groupId}&expenseId=${item.share.expenseId}`)
  else if (item.txn) router.push(`/txn/${item.txn.id}`)
}

/**
 * One line of money: what, where from, how much. Group bills show your share with the group and
 * who paid underneath. Unsplit card / UPI spends can be swiped right to split.
 */
export const FeedRow = memo(function FeedRow({ item }: { item: FeedItem }) {
  const t = useTheme()
  const hidden = usePrefs((s) => s.hideAmounts)
  const swipe = useRef<SwipeableMethods>(null)
  const cat = categoryOf(item.category)
  const money = (n: number) => (hidden ? '••••' : formatMoney(n, item.currency))
  const txn = item.txn
  const share = item.share
  const caption = share
    ? [share.groupName, share.payerNames.length ? `${share.payerNames.join(', ').replace(/^You\b/, 'you')} paid ${money(share.total)}` : null].filter(Boolean).join(' · ')
    : [cat.label, txn?.accountLabel, txn ? time(txn.occurredAt) : null].filter(Boolean).join(' · ')
  const note = share || txn?.status === 'split' ? 'your share' : txn?.status === 'settlement' ? 'settle-up' : !item.counts && !item.credit ? 'not counted' : null
  const row = (
    <Tap testID={`feed-${item.title}`} onPress={() => openFeedItem(item)} scaleTo={0.985} haptic="none" accessibilityRole="button" accessibilityLabel={`${item.title} ${formatMoney(item.amount, item.currency)}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, backgroundColor: t.bg }}>
        <View>
          <Tile label={item.title} />
          {share ? (
            <View style={{ position: 'absolute', right: -4, bottom: -4, borderRadius: 7, borderWidth: 2, borderColor: t.bg }}>
              <GroupCover id={share.groupId} name={share.groupName} size={20} />
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {item.title}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {caption}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Money amount={item.amount} currency={item.currency} sign={item.credit} tone={item.credit ? 'accent' : 'primary'} />
          {note ? (
            <Text variant="caption" tone="tertiary">
              {note}
            </Text>
          ) : null}
        </View>
      </View>
    </Tap>
  )
  if (!txn || !canSplit(txn)) return row
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.6}
      overshootFriction={8}
      leftThreshold={70}
      onSwipeableWillOpen={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        router.push(`/expense/new?txnId=${txn.id}`)
        setTimeout(() => swipe.current?.close(), 400)
      }}
      renderLeftActions={() => (
        <View style={{ flex: 1, backgroundColor: t.accent, borderRadius: radius.md, justifyContent: 'center', paddingLeft: 20 }}>
          <Text variant="subheading" tone="onAccent">
            Split
          </Text>
        </View>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  )
})

export const DayHeader = ({ at }: { at: number }) => (
  <Text variant="eyebrow" tone="secondary" style={{ marginTop: 24, marginBottom: 2 }}>
    {dayLabel(at)}
  </Text>
)

const ACTIVITY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  group_created: 'flag',
  member_added: 'person-add',
  member_joined: 'person-add',
  member_removed: 'person-remove',
  expense_added: 'receipt',
  expense_updated: 'create',
  expense_deleted: 'trash',
  settlement: 'swap-horizontal',
  settlement_deleted: 'trash',
  group_updated: 'settings',
}

export const ActivityRow = ({
  a,
  members,
  myMemberId,
  groupName,
  currency,
  onPress,
}: {
  a: GroupActivity
  members: GroupMember[]
  myMemberId: string | null
  groupName?: string
  currency: string
  onPress?: () => void
}) => {
  const t = useTheme()
  const hidden = usePrefs((s) => s.hideAmounts)
  const name = (id: string) => (id === myMemberId ? 'You' : (members.find((m) => m.id === id)?.name ?? 'Someone'))
  const actor = name(a.actor)
  const money = a.amount !== null ? (hidden ? '••••' : formatMoney(a.amount, currency)) : ''
  const text = (() => {
    switch (a.kind) {
      case 'group_created':
        return `${actor} created the group`
      case 'member_added':
        return `${actor} added ${a.title}`
      case 'member_joined':
        return `${a.title} joined`
      case 'member_removed':
        return `${actor} removed ${name(a.subjectId) === 'You' ? 'you' : name(a.subjectId)}`
      case 'expense_added':
        return `${actor} added “${a.title}” · ${money}`
      case 'expense_updated':
        return `${actor} edited “${a.title}”`
      case 'expense_deleted':
        return `${actor} deleted “${a.title}”`
      case 'settlement': {
        const [from, to] = a.title.split('→') as [string, string]
        return `${name(from)} paid ${name(to) === 'You' ? 'you' : name(to)} ${money}`
      }
      case 'settlement_deleted':
        return `${actor} deleted a payment`
      default:
        return `${actor} updated the group`
    }
  })()
  return (
    <Tap onPress={onPress} haptic="none" scaleTo={0.99} accessibilityRole="button" accessibilityLabel={text}>
      <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 10, alignItems: 'center' }}>
        <View>
          <Avatar name={members.find((m) => m.id === a.actor)?.name ?? actor} size={36} active={a.actor === myMemberId} />
          <View style={{ position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, borderRadius: 9, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={ACTIVITY_ICON[a.kind] ?? 'ellipse'} size={11} color={t.accent} />
          </View>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label" numberOfLines={2}>
            {text}
          </Text>
          <Text variant="caption" tone="secondary">
            {[groupName, relative(a.at)].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>
    </Tap>
  )
}

export const MemberPill = ({ name, label, selected, onPress, sub }: { name: string; label?: string; selected: boolean; onPress: () => void; sub?: string }) => {
  const t = useTheme()
  return (
    <Tap
      onPress={onPress}
      haptic="select"
      scaleTo={0.94}
      accessibilityRole="button"
      accessibilityLabel={label ?? name}
      style={{ alignItems: 'center', gap: 6, width: 68, opacity: selected ? 1 : 0.5 }}
    >
      <Avatar name={name} size={52} active={selected} />
      <Text variant="caption" numberOfLines={1} style={{ maxWidth: 68 }}>
        {label ?? name}
      </Text>
      {sub ? (
        <Text variant="caption" tone={selected ? 'accent' : 'tertiary'} style={{ fontSize: 11.5, fontFamily: fonts.textBold, fontVariant: ['tabular-nums'] }}>
          {sub}
        </Text>
      ) : null}
    </Tap>
  )
}
