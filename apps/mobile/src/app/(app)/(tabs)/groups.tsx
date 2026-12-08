import { router } from 'expo-router'
import { useMemo } from 'react'
import { View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'

import { useHub, usePeople } from '../../../lib/hub.tsx'
import { useTheme } from '../../../theme/index.tsx'
import { BalanceLabel, Screen } from '../../../ui/layout.tsx'
import { Avatar, AvatarStack, Button, Card, Divider, Empty, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'

const KIND_LABEL: Record<string, string> = { home: 'Home', trip: 'Trip', couple: 'Couple', friends: 'Friends', other: 'Group' }

export default function Groups() {
  const t = useTheme()
  const groups = useHub((s) => s.groups)
  const people = usePeople()
  const list = useMemo(() => Object.values(groups).sort((a, b) => b.lastActivityAt - a.lastActivityAt), [groups])

  return (
    <Screen tabBar>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text variant="title">Groups</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button testID="join-group" title="Join" size="sm" variant="secondary" icon="enter-outline" onPress={() => router.push('/join')} />
          <Button testID="new-group" title="New" size="sm" icon="add" onPress={() => router.push('/group/new')} />
        </View>
      </View>

      {list.length === 0 ? (
        <Card style={{ marginTop: 16 }}>
          <Empty
            emoji="🏝️"
            title="No groups yet"
            body="Create one for your flat, a trip or a friend. People don't need the app to be added — invite them later."
            action={<Button title="Create a group" icon="add" size="md" onPress={() => router.push('/group/new')} />}
          />
        </Card>
      ) : (
        <View style={{ gap: 12, marginTop: 16 }}>
          {list.map((g, i) => (
            <Animated.View key={g.id} entering={FadeInDown.delay(i * 40).springify().damping(18)}>
              <Tap testID={`group-${g.name}`} onPress={() => router.push(`/group/${g.id}`)} scaleTo={0.98} accessibilityLabel={g.name}>
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <Avatar name={g.name} emoji={g.emoji} size={52} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text variant="subheading" numberOfLines={1}>
                      {g.name}
                    </Text>
                    {g.myMemberId ? <BalanceLabel amount={g.myNet} currency={g.currency} size="label" /> : <Text variant="label" tone="tertiary">Syncing…</Text>}
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 8 }}>
                    <AvatarStack names={g.members.filter((m) => !m.removedAt).map((m) => m.name)} size={24} />
                    <Text variant="caption" tone="tertiary">
                      {KIND_LABEL[g.kind] ?? 'Group'} · {g.members.filter((m) => !m.removedAt).length}
                    </Text>
                  </View>
                </Card>
              </Tap>
            </Animated.View>
          ))}
        </View>
      )}

      {people.length > 0 ? (
        <>
          <SectionHeader title="People" />
          <Card style={{ paddingVertical: 4 }}>
            {people.map((p, i) => (
              <View key={p.key}>
                {i > 0 ? <Divider inset={54} /> : null}
                <Tap onPress={() => router.push(`/group/${p.groups[0]}`)} haptic="none" scaleTo={0.99} accessibilityLabel={p.name}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
                    <Avatar name={p.name} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyStrong">{p.name}</Text>
                      <Text variant="caption" tone="tertiary">
                        {p.groups.length} group{p.groups.length === 1 ? '' : 's'}
                      </Text>
                    </View>
                    <BalanceLabel amount={p.net} />
                  </View>
                </Tap>
              </View>
            ))}
          </Card>
        </>
      ) : null}
      <View style={{ height: 1, backgroundColor: t.bg }} />
    </Screen>
  )
}
