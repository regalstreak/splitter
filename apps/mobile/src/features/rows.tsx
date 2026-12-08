import { Ionicons } from '@expo/vector-icons'
import { categoryOf, formatMoney } from '@splitter/core'
import type { GroupActivity, GroupMember, Txn } from '@splitter/schema'
import { router } from 'expo-router'
import { View } from 'react-native'
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable'
import * as Haptics from 'expo-haptics'

import { dayLabel, relative, time } from '../lib/dates.ts'
import { usePrefs } from '../lib/prefs.ts'
import { radius, useTheme } from '../theme/index.tsx'
import { Money } from '../ui/layout.tsx'
import { Avatar, Badge, IconBubble, Tap, Text } from '../ui/primitives.tsx'

const STATUS: Record<string, { label: string; tone: 'neutral' | 'positive' | 'negative' | 'accent' } | undefined> = {
  new: { label: 'Review', tone: 'accent' },
  split: { label: 'Split', tone: 'positive' },
  ignored: { label: 'Ignored', tone: 'neutral' },
  settlement: { label: 'Settle-up', tone: 'neutral' },
}

export const TxnRow = ({ txn, onSplit, onPersonal }: { txn: Txn; onSplit?: () => void; onPersonal?: () => void }) => {
  const t = useTheme()
  const cat = categoryOf(txn.category)
  const status = STATUS[txn.status]
  const credit = txn.direction === 'credit'
  const row = (
    <Tap testID={`txn-${txn.id}`} onPress={() => router.push(`/txn/${txn.id}`)} scaleTo={0.985} haptic="none" accessibilityRole="button" accessibilityLabel={`${txn.merchant} ${formatMoney(txn.amount, txn.currency)}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, backgroundColor: t.bg }}>
        <IconBubble emoji={cat.emoji} color={cat.color} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {txn.merchant}
          </Text>
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {[txn.accountLabel, time(txn.occurredAt)].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Money amount={txn.amount} currency={txn.currency} sign={credit} style={credit ? { color: t.positive } : undefined} />
          {txn.status === 'split' && txn.myShare !== null ? (
            <Text variant="caption" tone="secondary">
              your share {formatMoney(txn.myShare, txn.currency)}
            </Text>
          ) : status ? (
            <Badge label={status.label} tone={status.tone} />
          ) : null}
        </View>
      </View>
    </Tap>
  )
  if (!onSplit && !onPersonal) return row
  return (
    <ReanimatedSwipeable
      friction={1.6}
      overshootFriction={8}
      leftThreshold={70}
      rightThreshold={70}
      onSwipeableWillOpen={(dir) => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        if (dir === 'left') onSplit?.()
        else onPersonal?.()
      }}
      renderLeftActions={() => (
        <View style={{ flex: 1, backgroundColor: t.accent, borderRadius: radius.md, justifyContent: 'center', paddingLeft: 20 }}>
          <Text variant="bodyStrong" tone="onAccent">
            Split →
          </Text>
        </View>
      )}
      renderRightActions={() => (
        <View style={{ flex: 1, backgroundColor: t.surface3, borderRadius: radius.md, justifyContent: 'center', alignItems: 'flex-end', paddingRight: 20 }}>
          <Text variant="bodyStrong">← Personal</Text>
        </View>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  )
}

export const DayHeader = ({ at }: { at: number }) => (
  <Text variant="overline" tone="tertiary" style={{ marginTop: 18, marginBottom: 4 }}>
    {dayLabel(at)}
  </Text>
)

const ACTIVITY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  group_created: 'sparkles',
  member_added: 'person-add',
  member_joined: 'hand-left',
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
        return `${actor} removed ${name(a.subjectId)}`
      case 'expense_added':
        return `${actor} added “${a.title}” · ${money}`
      case 'expense_updated':
        return `${actor} edited “${a.title}”`
      case 'expense_deleted':
        return `${actor} deleted “${a.title}”`
      case 'settlement': {
        const [from, to] = a.title.split('→') as [string, string]
        return `${name(from)} paid ${name(to)} ${money}`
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
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={ACTIVITY_ICON[a.kind] ?? 'ellipse'} size={17} color={t.textSecondary} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label" numberOfLines={2}>
            {text}
          </Text>
          <Text variant="caption" tone="tertiary">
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
      style={{ alignItems: 'center', gap: 6, width: 68, opacity: selected ? 1 : 0.45 }}
    >
      <View style={{ borderRadius: 28, borderWidth: 2, borderColor: selected ? t.accent : 'transparent', padding: 2 }}>
        <Avatar name={name} size={48} />
      </View>
      <Text variant="caption" numberOfLines={1} style={{ maxWidth: 68 }}>
        {label ?? name}
      </Text>
      {sub ? (
        <Text variant="caption" tone="tertiary" style={{ fontSize: 11, fontVariant: ['tabular-nums'] }}>
          {sub}
        </Text>
      ) : null}
    </Tap>
  )
}
