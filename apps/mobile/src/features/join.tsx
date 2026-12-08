import { groupTables, type GroupMember } from '@splitter/schema'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'

import { claimMembership, joinGroup } from '../lib/actions.ts'
import { useTheme } from '../theme/index.tsx'
import { toast } from '../ui/layout.tsx'
import { Avatar, Button, Card, Empty, Tap, Text } from '../ui/primitives.tsx'

/** Join with an invite code, then pick which placeholder member you are (or join as new). */
export const JoinFlow = ({ code }: { code: string }) => {
  const t = useTheme()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; message: string } | { status: 'pick'; groupId: string; name: string; emoji: string; members: GroupMember[] }>({ status: 'loading' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    joinGroup(code)
      .then((r) => {
        if (cancelled) return
        const members = r.store.query(groupTables.members.where({ removedAt: null })).filter((m) => !m.userId)
        setState({ status: 'pick', groupId: r.groupId, name: r.name, emoji: r.emoji, members: [...members] })
      })
      .catch((e) => !cancelled && setState({ status: 'error', message: (e as Error).message }))
    return () => {
      cancelled = true
    }
  }, [code])

  const choose = async (memberId: string | null) => {
    if (state.status !== 'pick') return
    setBusy(true)
    try {
      await claimMembership(state.groupId, memberId)
      toast(`Joined ${state.name}`)
      router.dismissAll()
      router.push(`/group/${state.groupId}`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setBusy(false)
    }
  }

  if (state.status === 'loading')
    return (
      <View style={{ alignItems: 'center', gap: 14, paddingTop: 60 }}>
        <ActivityIndicator color={t.accent} />
        <Text tone="secondary">Joining and syncing the group…</Text>
      </View>
    )
  if (state.status === 'error') return <Empty emoji="🤔" title="Couldn't join" body={state.message} action={<Button title="Close" size="md" onPress={() => router.back()} />} />

  return (
    <Animated.View entering={FadeInDown.springify().damping(16)} style={{ gap: 16, padding: 20 }}>
      <View style={{ alignItems: 'center', gap: 10 }}>
        <Avatar name={state.name} emoji={state.emoji} size={72} />
        <Text variant="title">{state.name}</Text>
        <Text variant="label" tone="secondary" style={{ textAlign: 'center' }}>
          {state.members.length ? 'Which one is you? Your past expenses stay attached.' : 'Join as a new member.'}
        </Text>
      </View>
      {state.members.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {state.members.map((m) => (
            <Tap key={m.id} testID={`claim-${m.name}`} onPress={() => choose(m.id)} disabled={busy} haptic="medium" accessibilityLabel={`I'm ${m.name}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
                <Avatar name={m.name} size={40} />
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  I'm {m.name}
                </Text>
              </View>
            </Tap>
          ))}
        </Card>
      ) : null}
      <Button testID="join-as-new" title={state.members.length ? "I'm not listed — join as new" : 'Join group'} variant={state.members.length ? 'secondary' : 'primary'} loading={busy} onPress={() => choose(null)} />
    </Animated.View>
  )
}
