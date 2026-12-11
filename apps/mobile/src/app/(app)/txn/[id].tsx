import { CATEGORIES, categoryOf } from '@splitter/core'
import { userEvents } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, TextInput, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { setTxnCategory, setTxnStatus, undoSplit } from '../../../lib/actions.ts'
import { dayLabel, time } from '../../../lib/dates.ts'
import { useHub } from '../../../lib/hub.tsx'
import { useUserStore } from '../../../lib/stores.ts'
import { useUserData } from '../../../lib/data.ts'
import { fonts, radius, useTheme } from '../../../theme/index.tsx'
import { Header, Money, Screen, toast } from '../../../ui/layout.tsx'
import { GroupCover } from '../../../ui/art.tsx'
import { rise } from '../../../ui/motion.ts'
import { Badge, Button, Card, Chip, Divider, Row, SectionHeader, Text, Toggle } from '../../../ui/primitives.tsx'

const SOURCE: Record<string, string> = { gmail: 'Gmail', forward: 'Forwarded email', manual: 'Added by you', dev: 'Simulated alert' }

export default function TxnDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const t = useTheme()
  const userStore = useUserStore()
  const { transactions } = useUserData()
  const txn = useMemo(() => transactions.find((x) => x.id === id), [transactions, id])
  const group = useHub((s) => (txn?.groupId ? s.groups[txn.groupId] : undefined))
  const [always, setAlways] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  if (!txn)
    return (
      <Screen header={<Header />}>
        <Text tone="secondary">Transaction not found.</Text>
      </Screen>
    )

  const cat = categoryOf(txn.category)
  const credit = txn.direction === 'credit'

  return (
    <Screen header={<Header title="" />} art="flow" artHeight={320}>
      <Animated.View entering={rise(0, 48)} style={{ alignItems: 'center', gap: 4, marginTop: 56, marginBottom: 24 }}>
        <Text variant="eyebrow" tone="accent">
          {cat.label}
        </Text>
        <Text variant="title" style={{ textAlign: 'center' }}>
          {txn.merchant}
        </Text>
        <Money amount={txn.amount} currency={txn.currency} variant="hero" tone="accent" sign={credit} />
        <Text variant="body" tone="secondary">
          {dayLabel(txn.occurredAt)}, {time(txn.occurredAt)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
          {txn.accountLabel ? <Badge label={txn.accountLabel} /> : null}
          <Badge label={txn.channel === 'upi' ? 'UPI' : txn.channel === 'card' ? 'Card' : txn.channel} />
          <Badge label={SOURCE[txn.source] ?? txn.source} />
        </View>
      </Animated.View>

      {txn.status === 'split' && txn.groupId ? (
        <View>
          <Divider />
          <Row
            left={<GroupCover id={txn.groupId} name={group?.name ?? '?'} size={44} />}
            title={`Split with ${group?.name ?? 'group'}`}
            subtitle={txn.myShare !== null ? 'Your share' : undefined}
            right={txn.myShare !== null ? <Money amount={txn.myShare} currency={txn.currency} variant="subheading" tone="accent" /> : undefined}
            onPress={() => router.push(txn.expenseId ? `/expense/new?groupId=${txn.groupId}&expenseId=${txn.expenseId}` : `/group/${txn.groupId}`)}
          />
          <Divider />
          <Button
            testID="txn-unsplit"
            title="Undo split"
            variant="ghost"
            size="md"
            icon="arrow-undo"
            style={{ marginTop: 10 }}
            onPress={() =>
              Alert.alert('Undo this split?', `This removes the expense from ${group?.name ?? 'the group'} for everyone, and the full amount counts as your own spend again.`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Undo split',
                  style: 'destructive',
                  onPress: () =>
                    undoSplit(txn)
                      .then(() => toast('Split undone'))
                      .catch((e) => toast((e as Error).message, 'alert-circle')),
                },
              ])
            }
          />
        </View>
      ) : !credit ? (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <Button testID="txn-split" title="Split" style={{ flex: 1 }} onPress={() => router.push(`/expense/new?txnId=${txn.id}`)} />
          {txn.status === 'ignored' ? (
            <Button title="Count it" variant="secondary" style={{ flex: 1 }} onPress={() => setTxnStatus(userStore, txn.id, 'new')} />
          ) : (
            <Button
              testID="txn-ignore"
              title="Don’t count it"
              variant="secondary"
              style={{ flex: 1 }}
              onPress={() => {
                setTxnStatus(userStore, txn.id, 'ignored')
                toast('Left out of your spend')
              }}
            />
          )}
        </View>
      ) : (
        <Card style={{ marginTop: 10, gap: 12 }}>
          <Text variant="body" tone="secondary">
            Money in. If a friend paid you back, record it in the group with Settle so balances update.
          </Text>
          <Button
            title="Mark as settle-up (not income)"
            size="md"
            variant="secondary"
            onPress={() => {
              setTxnStatus(userStore, txn.id, 'settlement')
              toast('Excluded from income')
            }}
          />
        </Card>
      )}

      <SectionHeader title="Category" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {CATEGORIES.map((c) => (
          <Chip key={c.id} label={c.label} selected={c.id === txn.category} onPress={() => setTxnCategory(userStore, txn, c.id, always)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 }}>
        <Text variant="body" style={{ flex: 1 }}>
          Always use this category for {txn.merchant}
        </Text>
        <Toggle
          value={always}
          onChange={(v) => {
            setAlways(v)
            if (v) {
              setTxnCategory(userStore, txn, txn.category, true)
              toast(`Rule saved for ${txn.merchant}`)
            }
          }}
        />
      </View>

      <SectionHeader title="Note" />
      <TextInput
        value={note ?? txn.note ?? ''}
        onChangeText={setNote}
        onEndEditing={() => note !== null && userStore.commit(userEvents.txnEdited({ id: txn.id, note: note || null, at: Date.now() }))}
        placeholder="Add a note"
        placeholderTextColor={t.textTertiary}
        multiline
        keyboardAppearance={t.scheme}
        style={{ minHeight: 80, borderRadius: radius.md, backgroundColor: t.surface, color: t.text, padding: 14, fontSize: 16, fontFamily: fonts.text, textAlignVertical: 'top' }}
      />

      <View style={{ marginTop: 28, gap: 10 }}>
        {txn.status !== 'ignored' && !credit ? (
          <Button
            title="Not a spend (transfer / refund)"
            variant="secondary"
            onPress={() => {
              setTxnStatus(userStore, txn.id, 'ignored')
              toast('Excluded from spend')
            }}
          />
        ) : null}
        <Button
          title="Delete"
          variant="danger"
          onPress={() =>
            Alert.alert('Delete transaction?', 'It will be removed from your spend history.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  userStore.commit(userEvents.txnDeleted({ id: txn.id, at: Date.now() }))
                  router.back()
                },
              },
            ])
          }
        />
      </View>
    </Screen>
  )
}
