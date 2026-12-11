import type { GroupMember } from '@splitter/schema'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import Animated from 'react-native-reanimated'

import { claimMembership, joinGroup } from '../lib/actions.ts'
import { groupSmall } from '../lib/data.ts'
import { useTheme } from '../theme/index.tsx'
import { GroupCover } from '../ui/art.tsx'
import { toast } from '../ui/layout.tsx'
import { rise } from '../ui/motion.ts'
import { Avatar, Button, Divider, Empty, Tap, Text } from '../ui/primitives.tsx'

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
        const members = groupSmall(r.groupId).members.filter((m) => m.removedAt === null && !m.userId)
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
      // From the "Join a group" sheet: close it and open the group on top of the tabs. From an
      // invite link the join screen is the whole stack (dismissAll() has nothing to pop): swap it
      // for the group, so Back doesn't return to the finished join screen.
      if (router.canDismiss()) {
        router.dismissAll()
        router.push(`/group/${state.groupId}`)
      } else router.replace(`/group/${state.groupId}`)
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
  if (state.status === 'error') return <Empty title="Couldn’t join" body={state.message} action={<Button title="Close" size="md" variant="white" onPress={() => router.back()} />} />

  return (
    <Animated.View entering={rise(0, 48)} style={{ gap: 20, padding: 20 }}>
      <View style={{ alignItems: 'center', gap: 10 }}>
        <GroupCover id={state.groupId} name={state.name} size={84} />
        <Text variant="title" tone="accent">
          {state.name}
        </Text>
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          {state.members.length ? 'Which one is you? Your past expenses stay attached.' : 'Join as a new member.'}
        </Text>
      </View>
      {state.members.length ? (
        <View>
          {state.members.map((m, i) => (
            <Tap key={m.id} testID={`claim-${m.name}`} onPress={() => choose(m.id)} disabled={busy} haptic="medium" accessibilityLabel={`I'm ${m.name}`}>
              {i > 0 ? <Divider inset={52} /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
                <Avatar name={m.name} size={40} />
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  I'm {m.name}
                </Text>
              </View>
            </Tap>
          ))}
        </View>
      ) : null}
      <Button testID="join-as-new" title={state.members.length ? 'I’m not listed. Join as new' : 'Join group'} variant={state.members.length ? 'secondary' : 'primary'} loading={busy} onPress={() => choose(null)} />
    </Animated.View>
  )
}
