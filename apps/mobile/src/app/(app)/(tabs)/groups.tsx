import { router } from 'expo-router'
import { useMemo } from 'react'
import { View } from 'react-native'
import Animated from 'react-native-reanimated'

import { useHub, usePeople } from '../../../lib/hub.tsx'
import { GroupCover } from '../../../ui/art.tsx'
import { BalanceLabel, PageTitle, Screen } from '../../../ui/layout.tsx'
import { rise } from '../../../ui/motion.ts'
import { Avatar, Button, Divider, Empty, IconButton, SectionHeader, Tap, Text } from '../../../ui/primitives.tsx'

const KIND_LABEL: Record<string, string> = { home: 'Home', trip: 'Trip', couple: 'Couple', friends: 'Friends', other: 'Group' }

export default function Groups() {
  const groups = useHub((s) => s.groups)
  const people = usePeople()
  const list = useMemo(() => Object.values(groups).sort((a, b) => b.lastActivityAt - a.lastActivityAt), [groups])

  return (
    <Screen tabBar tone="lilac" art="corner" artHeight={260}>
      <PageTitle
        right={
          <>
            <Button testID="join-group" title="Join" size="sm" variant="secondary" onPress={() => router.push('/join')} />
            <IconButton testID="new-group" icon="add" label="New group" tone="accent" size={36} onPress={() => router.push('/group/new')} />
          </>
        }
      >
        Groups
      </PageTitle>

      {list.length === 0 ? (
        <Empty
          title="No groups yet"
          body="Your flat, a trip, or a friend. People don’t need the app to be added."
          action={<Button title="Create a group" icon="add" size="md" onPress={() => router.push('/group/new')} />}
        />
      ) : (
        <View style={{ marginTop: 12 }}>
          {list.map((g, i) => {
            const active = g.members.filter((m) => !m.removedAt)
            return (
              <Animated.View key={g.id} entering={rise(i)}>
                {i > 0 ? <Divider inset={72} /> : null}
                <Tap testID={`group-${g.name}`} onPress={() => router.push(`/group/${g.id}`)} scaleTo={0.985} haptic="none" accessibilityLabel={g.name}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 14 }}>
                    <GroupCover id={g.id} name={g.name} size={56} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text variant="subheading" numberOfLines={1}>
                        {g.name}
                      </Text>
                      {g.myMemberId ? (
                        <BalanceLabel amount={g.myNet} currency={g.currency} size="label" />
                      ) : (
                        <Text variant="label" tone="tertiary">
                          Syncing…
                        </Text>
                      )}
                      <Text variant="caption" tone="secondary">
                        {KIND_LABEL[g.kind] ?? 'Group'} · {active.length} {active.length === 1 ? 'person' : 'people'}
                      </Text>
                    </View>
                  </View>
                </Tap>
              </Animated.View>
            )
          })}
        </View>
      )}

      {people.length > 0 ? (
        <>
          <SectionHeader title="People" />
          {people.map((p, i) => (
            <Animated.View key={p.key} entering={rise(i, 16, 200)}>
              {i > 0 ? <Divider inset={56} /> : null}
              <Tap onPress={() => router.push(`/group/${p.groups[0]}`)} haptic="none" scaleTo={0.99} accessibilityLabel={p.name}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 12 }}>
                  <Avatar name={p.name} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyStrong">{p.name}</Text>
                    <Text variant="caption" tone="secondary">
                      {p.groups.length} group{p.groups.length === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <BalanceLabel amount={p.net} />
                </View>
              </Tap>
            </Animated.View>
          ))}
        </>
      ) : null}
    </Screen>
  )
}
