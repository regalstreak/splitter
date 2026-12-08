import { queryDb } from '@livestore/livestore'
import { CATEGORIES, categoryOf } from '@splitter/core'
import { userEvents, userTables } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, TextInput, View } from 'react-native'

import { setTxnCategory, setTxnStatus } from '../../../lib/actions.ts'
import { dayLabel, time } from '../../../lib/dates.ts'
import { useHub } from '../../../lib/hub.tsx'
import { useUserStore } from '../../../lib/stores.ts'
import { radius, useTheme } from '../../../theme/index.tsx'
import { Header, Money, Screen, toast } from '../../../ui/layout.tsx'
import { Badge, Button, Card, Chip, IconBubble, Row, SectionHeader, Text, Toggle } from '../../../ui/primitives.tsx'

const SOURCE: Record<string, string> = { gmail: 'Gmail', forward: 'Forwarded email', manual: 'Added by you', dev: 'Simulated alert' }

export default function TxnDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const t = useTheme()
  const userStore = useUserStore()
  const txn = userStore.useQuery(useMemo(() => queryDb(userTables.transactions.where({ id: id! }).first()), [id]))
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
    <Screen header={<Header title="" />}>
      <View style={{ alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <IconBubble emoji={cat.emoji} color={cat.color} size={64} />
        <Text variant="heading" style={{ textAlign: 'center' }}>
          {txn.merchant}
        </Text>
        <Money amount={txn.amount} currency={txn.currency} variant="display" sign={credit} style={credit ? { color: t.positive } : undefined} />
        <Text variant="caption" tone="tertiary">
          {dayLabel(txn.occurredAt)} · {time(txn.occurredAt)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {txn.accountLabel ? <Badge label={txn.accountLabel} /> : null}
          <Badge label={txn.channel.toUpperCase()} />
          <Badge label={SOURCE[txn.source] ?? txn.source} tone="accent" />
        </View>
      </View>

      {txn.status === 'split' && txn.groupId ? (
        <Card style={{ marginTop: 10 }}>
          <Row
            left={<Text style={{ fontSize: 26 }}>{group?.emoji ?? '👥'}</Text>}
            title={`Split with ${group?.name ?? 'group'}`}
            subtitle={txn.myShare !== null ? `Your share` : undefined}
            right={txn.myShare !== null ? <Money amount={txn.myShare} currency={txn.currency} variant="subheading" /> : undefined}
            onPress={() => router.push(txn.expenseId ? `/expense/${txn.groupId}/${txn.expenseId}` : `/group/${txn.groupId}`)}
          />
        </Card>
      ) : !credit ? (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <Button testID="txn-split" title="Split" icon="people" style={{ flex: 1 }} onPress={() => router.push(`/expense/new?txnId=${txn.id}`)} />
          {txn.status === 'personal' ? (
            <Button title="Undo personal" variant="secondary" style={{ flex: 1 }} onPress={() => setTxnStatus(userStore, txn.id, 'new')} />
          ) : (
            <Button
              testID="txn-personal"
              title="Personal"
              icon="person"
              variant="secondary"
              style={{ flex: 1 }}
              onPress={() => {
                setTxnStatus(userStore, txn.id, 'personal')
                toast('Marked personal')
              }}
            />
          )}
        </View>
      ) : (
        <Card style={{ marginTop: 10, gap: 12 }}>
          <Text variant="label" tone="secondary">
            Money in. If a friend paid you back, record it in the group via “Settle up” so balances update.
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
          <Chip key={c.id} label={c.label} emoji={c.emoji} selected={c.id === txn.category} onPress={() => setTxnCategory(userStore, txn, c.id, always)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 }}>
        <Text variant="label" tone="secondary" style={{ flex: 1 }}>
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
        style={{ minHeight: 80, borderRadius: radius.md, backgroundColor: t.surface2, color: t.text, padding: 14, fontSize: 16, textAlignVertical: 'top' }}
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
          icon="trash"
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
