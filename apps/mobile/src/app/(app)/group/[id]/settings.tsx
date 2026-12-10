import { queryDb } from '@livestore/livestore'
import { isValidVpa } from '@splitter/core'
import { groupEvents, groupTables } from '@splitter/schema'
import { router, useLocalSearchParams } from 'expo-router'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'

import { shareInvite } from '../../../../features/invite.ts'
import { addMember, leaveGroup } from '../../../../lib/actions.ts'
import { api } from '../../../../lib/api.ts'
import { useGroupSummary } from '../../../../lib/hub.tsx'
import { useGroupStore } from '../../../../lib/stores.ts'
import { useTheme } from '../../../../theme/index.tsx'
import { Header, Screen, toast } from '../../../../ui/layout.tsx'
import { Avatar, Button, Card, Divider, IconButton, Input, SectionHeader, Text, Toggle } from '../../../../ui/primitives.tsx'

export default function GroupSettingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} />}>
      <GroupSettings id={id!} />
    </Suspense>
  )
}

const GroupSettings = ({ id }: { id: string }) => {
  const t = useTheme()
  const store = useGroupStore(id)
  const summary = useGroupSummary(id)
  const [name, setName] = useState(summary?.name ?? '')
  // the group can load after the first render (refresh / deep link): pick up its name then
  useEffect(() => {
    if (summary?.name) setName((n) => n || summary.name)
  }, [summary?.name])
  const [memberName, setMemberName] = useState('')
  const [memberVpa, setMemberVpa] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editVpa, setEditVpa] = useState('')
  const me = summary?.myMemberId
  const info = store.useQuery(useMemo(() => queryDb(groupTables.info.first(), { label: 'settingsInfo' }), []))
  if (!summary || !me) return <Header title="Settings" />
  // Mirrors the server rules (apps/server/src/authz.ts) so we never offer an action it would reject.
  const isCreator = info?.createdBy === me
  const canEdit = (m: { id: string; userId: string | null; addedBy: string }) => m.id === me || (!m.userId && (m.addedBy === me || isCreator))
  const canRemove = (m: { id: string }) => isCreator && m.id !== me

  const resetInvite = () =>
    Alert.alert('Reset the invite code?', 'The old code and link stop working. Share the new one with people who haven’t joined yet.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset',
        style: 'destructive',
        onPress: () =>
          api
            .rotateInvite(id)
            .then((r) => toast(`New invite code ${r.code}`))
            .catch((e) => toast((e as Error).message, 'alert-circle')),
      },
    ])

  const now = () => Date.now()

  const saveName = () => {
    if (!name.trim() || name.trim() === summary.name) return
    store.commit(groupEvents.groupUpdated({ name: name.trim(), actor: me, at: now() }))
    toast('Group renamed')
  }

  const add = () => {
    if (!memberName.trim()) return
    if (memberVpa && !isValidVpa(memberVpa)) return toast('That UPI ID looks off', 'alert-circle')
    addMember(store, me, memberName.trim(), memberVpa.trim() || null)
    setMemberName('')
    setMemberVpa('')
    toast('Member added')
  }

  const remove = (memberId: string, memberName: string) => {
    const balance = summary.debts.some((d) => d.from === memberId || d.to === memberId)
    Alert.alert(`Remove ${memberName}?`, balance ? 'They still have an unsettled balance. Their history stays in the group.' : 'Their history stays in the group.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => store.commit(groupEvents.memberRemoved({ memberId, actor: me, at: now() })) },
    ])
  }

  const saveVpa = (memberId: string) => {
    if (editVpa && !isValidVpa(editVpa)) return toast('That UPI ID looks off', 'alert-circle')
    store.commit(groupEvents.memberUpdated({ memberId, upiVpa: editVpa.trim() || null, actor: me, at: now() }))
    setEditing(null)
  }

  return (
    <Screen header={<Header title="Group settings" />}>
      <Card style={{ gap: 12 }}>
        <Input label="Name" value={name} onChangeText={setName} onEndEditing={saveName} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">Simplify debts</Text>
            <Text variant="caption" tone="tertiary">
              Fewer payments: A owes B, B owes C → A pays C.
            </Text>
          </View>
          <Toggle value={summary.simplify} onChange={(v) => store.commit(groupEvents.groupUpdated({ simplifyDebts: v, actor: me, at: now() }))} />
        </View>
      </Card>

      <SectionHeader title="Members" action="Invite link" onAction={() => shareInvite(id, summary.name)} />
      <Card style={{ paddingVertical: 4 }}>
        {summary.members
          .filter((m) => !m.removedAt)
          .map((m, i) => (
            <View key={m.id}>
              {i > 0 ? <Divider inset={50} /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                <Avatar name={m.name} size={36} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">
                    {m.name}
                    {m.id === me ? ' (you)' : ''}
                  </Text>
                  {editing === m.id ? (
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                      <Input value={editVpa} onChangeText={setEditVpa} autoCapitalize="none" placeholder="name@upi" style={{ height: 40, flex: 1 }} autoFocus />
                      <Button title="Save" size="sm" onPress={() => saveVpa(m.id)} />
                    </View>
                  ) : (
                    <Text variant="caption" tone="tertiary" onPress={canEdit(m) ? () => (setEditing(m.id), setEditVpa(m.upiVpa ?? '')) : undefined}>
                      {m.upiVpa ?? (canEdit(m) ? 'Add UPI ID' : 'No UPI ID')} · {m.userId ? 'on Splitter' : 'invited'}
                    </Text>
                  )}
                </View>
                {canRemove(m) ? <IconButton icon="remove-circle-outline" label={`Remove ${m.name}`} tone="clear" size={34} onPress={() => remove(m.id, m.name)} /> : null}
              </View>
            </View>
          ))}
      </Card>

      <SectionHeader title="Add someone" />
      <Card style={{ gap: 12 }}>
        <Input placeholder="Name" value={memberName} onChangeText={setMemberName} autoCapitalize="words" />
        <Input placeholder="UPI ID (optional)" value={memberVpa} onChangeText={setMemberVpa} autoCapitalize="none" autoCorrect={false} />
        <Button title="Add member" icon="person-add" size="md" variant="secondary" onPress={add} />
      </Card>

      <View style={{ marginTop: 28, gap: 10 }}>
        {isCreator ? <Button title="Reset invite code" variant="secondary" onPress={resetInvite} /> : null}
        <Button
          title="Leave group"
          variant="danger"
          onPress={() =>
            Alert.alert('Leave this group?', 'It disappears from your app. Others keep the history.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Leave',
                style: 'destructive',
                onPress: async () => {
                  await leaveGroup(id)
                  router.dismissAll()
                  router.replace('/groups')
                },
              },
            ])
          }
        />
      </View>
      <View style={{ height: 1, backgroundColor: t.bg }} />
    </Screen>
  )
}
