import { Ionicons } from '@expo/vector-icons'
import { CATEGORIES, categorize, formatMoney, merchantKey, parseAmount, SplitError, suggestGroup, type SplitType } from '@splitter/core'
import { splitsOf, userScope, type GroupExpense, type Txn } from '@splitter/schema'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native'
import Animated, { FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { MemberPill } from '../../../features/rows.tsx'
import { buildShares, deleteExpense, getHints, markTxnSplit, rememberSplit, saveExpense } from '../../../lib/actions.ts'
import { startOfDay, shortDate } from '../../../lib/dates.ts'
import { useMyGroups } from '../../../lib/hub.tsx'
import { getRow, useGroupSmall, useUserSmall } from '../../../lib/data.ts'
import { useExpense, useTxn } from '../../../lib/queries.ts'
import { useMe } from '../../../lib/session.ts'
import { useGroupStore, useUserStore } from '../../../lib/stores.ts'
import { fonts, radius, useTheme } from '../../../theme/index.tsx'
import { Keypad, useShake } from '../../../ui/keypad.tsx'
import { RangePicker } from '../../../ui/rangePicker.tsx'
import { Header, toast } from '../../../ui/layout.tsx'
import { rise } from '../../../ui/motion.ts'
import { Avatar, Button, Chip, Empty, Segmented, Tap, Text } from '../../../ui/primitives.tsx'

const toAmountString = (minor: number) => {
  const whole = Math.floor(minor / 100)
  const frac = minor % 100
  return frac ? `${whole}.${String(frac).padStart(2, '0')}` : String(whole)
}

const SPLIT_TYPES: { value: SplitType; label: string }[] = [
  { value: 'equal', label: 'Equally' },
  { value: 'exact', label: 'Amounts' },
  { value: 'percent', label: '%' },
  { value: 'shares', label: 'Shares' },
]

export default function NewExpense() {
  const params = useLocalSearchParams<{ groupId?: string; txnId?: string; expenseId?: string; moveFrom?: string }>()
  const moving = Boolean(params.moveFrom && params.expenseId)
  const groups = useMyGroups()
  const foundTxn = useTxn(params.txnId)
  const txn = foundTxn ?? undefined
  const initialGroup = useMemo(() => {
    if (moving) return groups.find((g) => g.id !== params.moveFrom)?.id ?? null
    if (params.groupId) return params.groupId
    if (txn) {
      const s = suggestGroup(getHints(), txn.merchantKey)
      if (s && groups.some((g) => g.id === s.groupId)) return s.groupId
    }
    return groups[0]?.id ?? null
  }, [params.groupId, params.moveFrom, moving, txn, groups])
  const [groupId, setGroupId] = useState<string | null>(initialGroup)
  useEffect(() => {
    if (!groupId && initialGroup) setGroupId(initialGroup)
  }, [initialGroup, groupId])

  const editing = Boolean(params.expenseId) && !moving

  return (
    <View style={{ flex: 1 }}>
      <Header modal title={moving ? 'Move to…' : editing ? 'Edit expense' : txn ? 'Split transaction' : 'Add expense'} />
      {groups.length === 0 ? (
        <Empty
          title="Create a group first"
          body="Expenses live in groups: your flat, a trip, or just you and one friend."
          action={<Button title="New group" icon="add" size="md" onPress={() => router.replace('/group/new')} />}
        />
      ) : (
        <>
          {!editing ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8, paddingVertical: 6 }}>
              {groups.filter((g) => g.id !== params.moveFrom).map((g) => (
                <Chip key={g.id} testID={`pick-group-${g.name}`} label={g.name} selected={g.id === groupId} onPress={() => setGroupId(g.id)} />
              ))}
            </ScrollView>
          ) : null}
          {params.txnId && foundTxn === undefined ? (
            <ActivityIndicator style={{ marginTop: 40 }} color="#8FB6FF" />
          ) : groupId ? (
            <Suspense fallback={<ActivityIndicator style={{ marginTop: 40 }} color="#8FB6FF" />}>
              <ExpenseForm key={groupId} groupId={groupId} txn={txn ?? null} expenseId={params.expenseId} moveFrom={moving ? params.moveFrom : undefined} canMove={groups.length > 1} />
            </Suspense>
          ) : null}
        </>
      )}
    </View>
  )
}

type TxnLike = { id: string; amount: number; currency: string; merchant: string; merchantKey: string; category: string; occurredAt: number } | null

const norm = (s: string) => s.trim().toLowerCase()

/**
 * moveFrom: the expense (expenseId) lives in that group and is being moved into groupId. The form
 * starts from it, with people matched by account (or name, for placeholders); saving adds it here
 * and deletes the original.
 */
const ExpenseForm = (props: { groupId: string; txn: TxnLike; expenseId?: string; moveFrom?: string; canMove?: boolean }) => {
  // the expense being edited is read from the device first; the form starts from it
  const found = useExpense(props.moveFrom ?? props.groupId, props.expenseId)
  if (props.expenseId && found === undefined) return <ActivityIndicator style={{ marginTop: 40 }} color="#8FB6FF" />
  return <ExpenseFormBody key={found?.id ?? 'new'} {...props} existing={found ?? undefined} />
}

const ExpenseFormBody = ({ groupId, txn, expenseId, moveFrom, canMove, existing }: { groupId: string; txn: TxnLike; expenseId?: string; moveFrom?: string; canMove?: boolean; existing: GroupExpense | undefined }) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const me = useMe()
  const userStore = useUserStore()
  const store = useGroupStore(groupId)
  const here = useGroupSmall(groupId)
  const info = here.info
  const allMembers = here.members
  const members = allMembers.filter((m) => !m.removedAt)
  const sourceStore = useGroupStore(moveFrom ?? groupId)
  const source = useGroupSmall(moveFrom ?? groupId)
  const existingSplits = useMemo(() => (existing ? splitsOf([existing]) : []), [existing])
  const sourceMembers = source.members
  const myGroupsData = useUserSmall().groups
  const myMemberId = members.find((m) => m.userId === me.userId)?.id ?? myGroupsData.find((g) => g.id === groupId)?.myMemberId ?? null
  const mySourceMemberId = moveFrom ? (sourceMembers.find((m) => m.userId === me.userId)?.id ?? myGroupsData.find((g) => g.id === moveFrom)?.myMemberId ?? null) : myMemberId
  // source member → member here (same account, else same name); identity when not moving
  const mapId = (id: string): string | null => {
    if (!moveFrom) return id
    if (id === mySourceMemberId) return myMemberId
    const src = sourceMembers.find((m) => m.id === id)
    if (!src) return null
    return members.find((m) => (src.userId && m.userId === src.userId) || norm(m.name) === norm(src.name))?.id ?? null
  }
  const sourceShares = existingSplits.filter((s) => s.role === 'share')
  const allMapped = sourceShares.every((s) => mapId(s.memberId))
  const currency = existing?.currency ?? txn?.currency ?? info?.currency ?? 'INR'

  const [amount, setAmount] = useState(existing ? toAmountString(existing.amount) : txn ? toAmountString(txn.amount) : '')
  const [keypad, setKeypad] = useState(!existing && !txn)
  const [description, setDescription] = useState(existing?.description ?? txn?.merchant ?? '')
  const [category, setCategory] = useState<string | null>(existing?.category ?? txn?.category ?? null)
  const [spentAt, setSpentAt] = useState(existing?.spentAt ?? txn?.occurredAt ?? Date.now())
  const [pickingDate, setPickingDate] = useState(false)
  const sourcePayer = existingSplits.find((s) => s.role === 'payer')?.memberId
  const [payer, setPayer] = useState<string | null>((sourcePayer && mapId(sourcePayer)) || myMemberId)
  // people who don't exist in the new group: fall back to an equal split among those who do
  const [splitType, setSplitType] = useState<SplitType>(existing && allMapped ? (existing.splitType as SplitType) : 'equal')
  const [included, setIncluded] = useState<Set<string>>(() => {
    if (!existing) return new Set(members.map((m) => m.id))
    const mapped = sourceShares.map((s) => mapId(s.memberId)).filter((x): x is string => Boolean(x))
    return new Set(mapped.length ? mapped : members.map((m) => m.id))
  })
  const [values, setValues] = useState<Record<string, string>>(() => {
    if (!existing || !allMapped) return {}
    const out: Record<string, string> = {}
    for (const s of sourceShares) {
      const id = mapId(s.memberId)
      if (id) out[id] = existing.splitType === 'exact' ? toAmountString(s.amount) : String(s.weight ?? '')
    }
    return out
  })
  const unmatched = moveFrom ? sourceShares.filter((s) => !mapId(s.memberId)).map((s) => sourceMembers.find((m) => m.id === s.memberId)?.name ?? '?') : []
  const [saving, setSaving] = useState(false)
  const shake = useShake()

  // members can arrive after first render (fresh group store syncing)
  useEffect(() => {
    if (!existing && included.size === 0 && members.length) setIncluded(new Set(members.map((m) => m.id)))
    if (!payer && myMemberId) setPayer(myMemberId)
  }, [members.length, myMemberId]) // eslint-disable-line react-hooks/exhaustive-deps

  const autoCategory = description ? categorize(description) : 'other'
  const effectiveCategory = category ?? autoCategory
  const minor = parseAmount(amount, currency) ?? 0

  const participants = members
    .filter((m) => included.has(m.id))
    .map((m) => ({
      id: m.id,
      value: splitType === 'equal' ? undefined : splitType === 'exact' ? (parseAmount(values[m.id] ?? '', currency) ?? 0) : Number(values[m.id] || (splitType === 'shares' ? 1 : 0)),
    }))

  const preview = useMemo(() => {
    if (minor <= 0 || participants.length === 0) return { shares: [] as { id: string; amount: number }[], error: null as string | null }
    try {
      return { shares: buildShares({ description, amount: minor, currency, category: effectiveCategory, spentAt, splitType, payers: [], participants }), error: null }
    } catch (e) {
      return { shares: [], error: e instanceof SplitError ? e.message : String(e) }
    }
  }, [minor, participants, splitType, currency, description, effectiveCategory, spentAt])

  const remaining = useMemo(() => {
    if (splitType === 'exact') return minor - participants.reduce((s, p) => s + (p.value ?? 0), 0)
    if (splitType === 'percent') return 100 - participants.reduce((s, p) => s + (p.value ?? 0), 0)
    return 0
  }, [splitType, participants, minor])

  const save = () => {
    if (minor <= 0) {
      shake.shake()
      setKeypad(true)
      return
    }
    if (!payer || !myMemberId) return toast('Pick who paid', 'alert-circle')
    if (preview.error || preview.shares.length === 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      return toast(preview.error ?? 'Pick who to split with', 'alert-circle')
    }
    setSaving(true)
    try {
      const { id, shares } = saveExpense(store, myMemberId, {
        id: moveFrom ? undefined : expenseId,
        description: description.trim() || txn?.merchant || 'Expense',
        amount: minor,
        currency,
        category: effectiveCategory,
        spentAt,
        splitType,
        payers: [{ memberId: payer, amount: minor }],
        participants,
        sourceTxnId: existing?.sourceTxnId ?? txn?.id ?? null,
      })
      const myShare = shares.find((s) => s.id === myMemberId)?.amount ?? 0
      if (moveFrom && existing) {
        if (mySourceMemberId) deleteExpense(sourceStore, mySourceMemberId, existing.id)
        // my own bank transaction follows the expense (the hub's reconciler covers everyone else's)
        if (existing.sourceTxnId && me.userId)
          void getRow<Txn>(userScope(me.userId), 'transactions', existing.sourceTxnId).then((linked) => {
            if (linked) markTxnSplit(userStore, linked.id, groupId, id, myShare)
          })
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        toast(`Moved to ${info?.name ?? 'group'}`)
        router.back()
        return
      }
      if (txn) {
        markTxnSplit(userStore, txn.id, groupId, id, myShare)
        rememberSplit(txn.merchantKey, { groupId, groupName: info?.name ?? 'Group', emoji: info?.emoji, memberCount: members.length })
      } else if (!expenseId) {
        rememberSplit(merchantKey(description), { groupId, groupName: info?.name ?? 'Group', emoji: info?.emoji, memberCount: members.length })
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      const lent = payer === myMemberId ? minor - myShare : -myShare
      toast(expenseId ? 'Expense updated' : lent > 0 ? `Added · you get back ${formatMoney(lent, currency)}` : `Added · you owe ${formatMoney(-lent, currency)}`)
      router.back()
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setSaving(false)
    }
  }

  const nameOf = (id: string) => (id === myMemberId ? 'You' : (allMembers.find((m) => m.id === id)?.name ?? '?'))
  const shareOf = (id: string) => preview.shares.find((s) => s.id === id)?.amount

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}>
        {/* Amount */}
        <Tap onPress={() => setKeypad(true)} haptic="none" scaleTo={0.98} accessibilityLabel="Amount">
          <Animated.View style={[{ alignItems: 'center', paddingVertical: 22 }, shake.style]}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <Text variant="title" tone={amount ? 'accent' : 'tertiary'} style={{ marginTop: 12, marginRight: 4 }}>{formatMoney(0, currency).replace(/[0-9.,]/g, '')}</Text>
              <Text testID="amount-display" variant="hero" tone={amount ? 'accent' : 'tertiary'} style={{ fontSize: 68, lineHeight: 76, fontVariant: ['tabular-nums'] }}>
                {amount ? Number(amount.split('.')[0]).toLocaleString('en-IN') + (amount.includes('.') ? `.${amount.split('.')[1]}` : '') : '0'}
              </Text>
            </View>
            {txn ? (
              <Text variant="caption" tone="secondary">
                From your {shortDate(txn.occurredAt)} transaction
              </Text>
            ) : null}
          </Animated.View>
        </Tap>

        {!keypad ? (
          <Animated.View entering={rise(0)} style={{ gap: 28 }}>
            <View style={{ gap: 10 }}>
              <TextInput
                testID="description-input"
                value={description}
                onChangeText={setDescription}
                placeholder="What was it for?"
                placeholderTextColor={t.textTertiary}
                selectionColor={t.accent}
                keyboardAppearance={t.scheme}
                style={{ fontSize: 20, fontFamily: fonts.display, color: t.text, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.borderStrong }}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
                {[CATEGORIES.find((c) => c.id === effectiveCategory)!, ...CATEGORIES.filter((c) => c.id !== effectiveCategory && !['investments', 'transfers', 'card_payment', 'income'].includes(c.id))].map((c) => (
                  <Chip key={c.id} label={c.label} selected={c.id === effectiveCategory} onPress={() => setCategory(c.id)} />
                ))}
              </ScrollView>
            </View>

            <View style={{ gap: 10 }}>
              <Text variant="eyebrow" tone="accent">
                Paid by
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 6 }}>
                {members.map((m) => (
                  <MemberPill key={m.id} name={m.name} label={nameOf(m.id)} selected={payer === m.id} onPress={() => setPayer(m.id)} />
                ))}
              </ScrollView>
            </View>

            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text variant="eyebrow" tone="accent">
                  Split
                </Text>
                {splitType !== 'equal' && remaining !== 0 ? (
                  <Text variant="caption" tone="accent" style={{ fontFamily: fonts.textBold }}>
                    {splitType === 'exact' ? `${formatMoney(Math.abs(remaining), currency)} ${remaining > 0 ? 'left' : 'over'}` : `${Math.abs(Math.round(remaining * 100) / 100)}% ${remaining > 0 ? 'left' : 'over'}`}
                  </Text>
                ) : null}
              </View>
              <Segmented options={SPLIT_TYPES} value={splitType} onChange={setSplitType} />
              <View>
                {members.map((m, i) => {
                  const on = included.has(m.id)
                  const share = shareOf(m.id)
                  return (
                    <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
                      <Tap
                        testID={`toggle-member-${m.name}`}
                        haptic="select"
                        onPress={() => {
                          const next = new Set(included)
                          if (on) next.delete(m.id)
                          else next.add(m.id)
                          setIncluded(next)
                        }}
                        accessibilityLabel={`Include ${m.name}`}
                        containerStyle={{ flex: 1 }}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
                      >
                        <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? t.accent : t.textTertiary} />
                        <Avatar name={m.name} size={32} />
                        <Text variant="bodyStrong" style={{ flex: 1, opacity: on ? 1 : 0.5 }} numberOfLines={1}>
                          {nameOf(m.id)}
                        </Text>
                      </Tap>
                      {on && splitType !== 'equal' ? (
                        <TextInput
                          value={values[m.id] ?? ''}
                          onChangeText={(v) => setValues({ ...values, [m.id]: v.replace(/[^0-9.]/g, '') })}
                          placeholder={splitType === 'shares' ? '1' : splitType === 'percent' ? '%' : '0'}
                          placeholderTextColor={t.textTertiary}
                          keyboardType="decimal-pad"
                          keyboardAppearance={t.scheme}
                          style={{ width: 76, height: 38, borderRadius: radius.sm, backgroundColor: t.surface2, color: t.text, textAlign: 'right', paddingHorizontal: 10, fontSize: 16, fontFamily: fonts.textBold, fontVariant: ['tabular-nums'] }}
                        />
                      ) : null}
                      <Text variant="number" tone={on ? 'primary' : 'tertiary'} style={{ width: 84, textAlign: 'right' }}>
                        {on && share !== undefined ? formatMoney(share, currency) : '—'}
                      </Text>
                    </View>
                  )
                })}
              </View>
              {preview.error && splitType !== 'equal' ? (
                <Text variant="caption" tone="accent">
                  {preview.error}
                </Text>
              ) : null}
            </View>

            <View style={{ gap: 10 }}>
              <Text variant="eyebrow" tone="accent">
                When
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {(() => {
                  const today = startOfDay(Date.now())
                  const day = startOfDay(spentAt)
                  const other = day !== today && day !== today - 864e5
                  return (
                    <>
                      <Chip label="Today" selected={day === today} onPress={() => setSpentAt(Date.now())} />
                      <Chip label="Yesterday" selected={day === today - 864e5} onPress={() => setSpentAt(Date.now() - 864e5)} />
                      <Chip label={other ? shortDate(spentAt) : 'Pick a date'} icon="calendar-outline" selected={other} onPress={() => setPickingDate(true)} />
                    </>
                  )
                })()}
              </View>
              <RangePicker
                single
                title="When was it?"
                visible={pickingDate}
                initial={{ start: spentAt, end: spentAt + 1 }}
                onClose={() => setPickingDate(false)}
                onApply={(dayStart) => {
                  // keep the time of day, move the date
                  setSpentAt(dayStart + (spentAt - startOfDay(spentAt)))
                  setPickingDate(false)
                }}
              />
            </View>

            {moveFrom && unmatched.length ? (
              <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
                {unmatched.join(', ')} {unmatched.length === 1 ? 'isn’t' : 'aren’t'} in {info?.name ?? 'this group'}, so it’s split equally among the people who are. Adjust it before moving.
              </Text>
            ) : null}
            {existing && myMemberId && !moveFrom ? (
              <View style={{ gap: 6, alignItems: 'center' }}>
                <Text variant="caption" tone="tertiary" style={{ textAlign: 'center' }}>
                  Added by {nameOf(existing.createdBy).replace(/^You$/, 'you')} · {shortDate(existing.createdAt)}
                  {existing.updatedAt !== existing.createdAt ? ` · edited by ${nameOf(existing.updatedBy).replace(/^You$/, 'you')}` : ''}
                </Text>
                {canMove ? (
                  <Button
                    testID="move-expense"
                    title="Move to another group"
                    variant="secondary"
                    size="md"
                    icon="swap-horizontal"
                    onPress={() => router.replace(`/expense/new?moveFrom=${groupId}&expenseId=${existing.id}`)}
                  />
                ) : null}
                <Button
                  testID="delete-expense"
                  title="Delete expense"
                  variant="danger"
                  size="md"
                  onPress={() =>
                    Alert.alert('Delete this expense?', `${existing.description} · ${formatMoney(existing.amount, existing.currency)}`, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () => {
                          deleteExpense(store, myMemberId, existing.id)
                          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
                          toast('Expense deleted')
                          router.back()
                        },
                      },
                    ])
                  }
                />
              </View>
            ) : null}
          </Animated.View>
        ) : null}
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), paddingTop: 8, gap: 12, backgroundColor: t.bg }}>
        {keypad ? (
          <Animated.View entering={rise(0)} exiting={FadeOut.duration(120)} style={{ gap: 12 }}>
            <Keypad value={amount} onChange={setAmount} onSubmit={() => (minor > 0 ? setKeypad(false) : shake.shake())} />
            <Button testID="amount-next" title="Next" onPress={() => (minor > 0 ? setKeypad(false) : shake.shake())} />
          </Animated.View>
        ) : (
          <Button
            testID="save-expense"
            title={moveFrom ? `Move to ${info?.name ?? 'group'}` : editing(expenseId) ? 'Save changes' : `Add ${minor ? formatMoney(minor, currency) : 'expense'}`}
            loading={saving}
            onPress={save}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

const editing = (id?: string) => Boolean(id)
