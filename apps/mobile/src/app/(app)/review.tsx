import { Ionicons } from '@expo/vector-icons'
import { categoryOf, formatMoney, suggestGroup } from '@splitter/core'
import type { Txn } from '@splitter/schema'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useMemo } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { FadeIn, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, ZoomIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { getHints, setTxnStatus, splitTxnEqually } from '../../lib/actions.ts'
import { dayLabel, time } from '../../lib/dates.ts'
import { useHub } from '../../lib/hub.tsx'
import { needsReview, reviewTxns$ } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { radius, useTheme } from '../../theme/index.tsx'
import { Header, Money, toast } from '../../ui/layout.tsx'
import { Badge, Button, Empty, IconBubble, Text } from '../../ui/primitives.tsx'

const SwipeCard = ({ txn, suggestion, onSplit, onPersonal }: { txn: Txn; suggestion: { groupId: string; groupName: string; emoji?: string } | null; onSplit: () => void; onPersonal: () => void }) => {
  const t = useTheme()
  const { width } = useWindowDimensions()
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const cat = categoryOf(txn.category)

  const fly = (dir: 1 | -1) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    if (dir === 1) onSplit()
    else onPersonal()
  }

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      x.value = e.translationX
      y.value = e.translationY * 0.3
    })
    .onEnd((e) => {
      const threshold = width * 0.28
      if (Math.abs(e.translationX) > threshold || Math.abs(e.velocityX) > 900) {
        const dir = e.translationX > 0 ? 1 : -1
        x.value = withTiming(dir * width * 1.4, { duration: 220 }, () => runOnJS(fly)(dir as 1 | -1))
      } else {
        x.value = withSpring(0, { damping: 15 })
        y.value = withSpring(0, { damping: 15 })
      }
    })

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${interpolate(x.value, [-width, width], [-14, 14])}deg` }],
  }))
  const splitHint = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 100], [0, 1], 'clamp') }))
  const personalHint = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [-100, 0], [1, 0], 'clamp') }))

  return (
    <GestureDetector gesture={pan}>
      <Animated.View entering={ZoomIn.springify().damping(16)} style={{ width: '100%' }}>
       <Animated.View style={style}>
        <View style={{ borderRadius: radius.xl, backgroundColor: t.surface, borderWidth: 1, borderColor: t.borderStrong, padding: 24, gap: 20, minHeight: 360, justifyContent: 'space-between' }}>
          <Animated.View style={[{ position: 'absolute', top: 24, left: 24, zIndex: 2 }, splitHint]}>
            <Badge label={suggestion ? `SPLIT · ${suggestion.groupName}` : 'SPLIT'} tone="accent" />
          </Animated.View>
          <Animated.View style={[{ position: 'absolute', top: 24, right: 24, zIndex: 2 }, personalHint]}>
            <Badge label="PERSONAL" />
          </Animated.View>
          <View style={{ alignItems: 'center', gap: 12, marginTop: 28 }}>
            <IconBubble emoji={cat.emoji} color={cat.color} size={72} />
            <Text variant="heading" style={{ textAlign: 'center' }} numberOfLines={2}>
              {txn.merchant}
            </Text>
            <Money amount={txn.amount} currency={txn.currency} variant="hero" />
            <Text variant="label" tone="secondary">
              {dayLabel(txn.occurredAt)} · {time(txn.occurredAt)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {txn.accountLabel ? <Badge label={txn.accountLabel} /> : null}
              <Badge label={cat.label} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text variant="caption" tone="tertiary">
              ← personal
            </Text>
            <Text variant="caption" tone="tertiary">
              split →
            </Text>
          </View>
        </View>
       </Animated.View>
      </Animated.View>
    </GestureDetector>
  )
}

export default function Review() {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const userStore = useUserStore()
  const queue = userStore.useQuery(reviewTxns$).filter(needsReview)
  const groups = useHub((s) => s.groups)
  const current = queue[0]

  const suggestion = useMemo(() => {
    if (!current) return null
    const s = suggestGroup(getHints(), current.merchantKey)
    return s && groups[s.groupId] ? s : null
  }, [current, groups])

  const personal = (txn: Txn) => {
    setTxnStatus(userStore, txn.id, 'personal')
  }

  const split = async (txn: Txn) => {
    if (!suggestion) {
      router.push(`/expense/new?txnId=${txn.id}`)
      return
    }
    try {
      const r = await splitTxnEqually(txn, suggestion.groupId)
      toast(`Split with ${r.groupName} · your share ${formatMoney(r.myShare, txn.currency)}`)
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={queue.length ? `${queue.length} to review` : 'Review'} />
      {!current ? (
        <Animated.View entering={FadeIn} style={{ flex: 1, justifyContent: 'center' }}>
          <Empty emoji="🎉" title="Inbox zero" body="Every transaction is split or marked personal." action={<Button title="Done" size="md" onPress={() => router.back()} />} />
        </Animated.View>
      ) : (
        <>
          <View style={{ flex: 1, padding: 20, justifyContent: 'center' }}>
            <SwipeCard key={current.id} txn={current} suggestion={suggestion} onSplit={() => split(current)} onPersonal={() => personal(current)} />
          </View>
          <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), gap: 10 }}>
            <Button
              testID="review-split"
              title={suggestion ? `Split with ${suggestion.emoji ?? ''} ${suggestion.groupName}`.replace(/\s+/g, ' ') : 'Split…'}
              icon="people"
              onPress={() => split(current)}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button testID="review-personal" title="Personal" variant="secondary" style={{ flex: 1 }} onPress={() => personal(current)} />
              {suggestion ? <Button title="Choose…" variant="secondary" style={{ flex: 1 }} onPress={() => router.push(`/expense/new?txnId=${current.id}`)} /> : null}
              <Button
                title=""
                icon="eye-off-outline"
                variant="secondary"
                style={{ width: 56 }}
                onPress={() => {
                  setTxnStatus(userStore, current.id, 'ignored')
                  toast('Ignored — not counted as spend')
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Ionicons name="hand-left-outline" size={14} color={t.textTertiary} />
              <Text variant="caption" tone="tertiary">
                Swipe right to split, left for personal
              </Text>
            </View>
          </View>
        </>
      )}
    </View>
  )
}
