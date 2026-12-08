import { categoryOf, formatMoney, suggestGroup } from '@splitter/core'
import type { Txn } from '@splitter/schema'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useMemo } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { FadeIn, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { getHints, setTxnStatus, splitTxnEqually } from '../../lib/actions.ts'
import { dayLabel, time } from '../../lib/dates.ts'
import { useHub } from '../../lib/hub.tsx'
import { needsReview, reviewTxns$ } from '../../lib/spend.ts'
import { useUserStore } from '../../lib/stores.ts'
import { radius, useTheme } from '../../theme/index.tsx'
import { Field } from '../../ui/art.tsx'
import { EASE_OUT, rise } from '../../ui/motion.ts'
import { Header, Money, toast } from '../../ui/layout.tsx'
import { Badge, Button, Empty, Text } from '../../ui/primitives.tsx'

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
        x.value = withTiming(dir * width * 1.4, { duration: 170 }, () => runOnJS(fly)(dir as 1 | -1))
      } else {
        x.value = withTiming(0, { duration: 300, easing: EASE_OUT })
        y.value = withTiming(0, { duration: 300, easing: EASE_OUT })
      }
    })

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${interpolate(x.value, [-width, width], [-6, 6])}deg` }],
  }))
  const splitHint = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 100], [0, 1], 'clamp') }))
  const personalHint = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [-100, 0], [1, 0], 'clamp') }))

  return (
    <GestureDetector gesture={pan}>
      <Animated.View entering={rise(0, 48)} style={{ width: '100%' }}>
       <Animated.View style={style}>
        <View style={{ borderRadius: radius.xl, backgroundColor: t.surface, overflow: 'hidden', padding: 24, gap: 20, minHeight: 400, justifyContent: 'space-between' }}>
          <Field kind="arcs" height={170} />
          <Animated.View style={[{ position: 'absolute', top: 24, left: 24, zIndex: 2 }, splitHint]}>
            <Badge label={suggestion ? `Split · ${suggestion.groupName}` : 'Split'} tone="accent" />
          </Animated.View>
          <Animated.View style={[{ position: 'absolute', top: 24, right: 24, zIndex: 2 }, personalHint]}>
            <Badge label="Personal" />
          </Animated.View>
          <View style={{ alignItems: 'center', gap: 6, marginTop: 120 }}>
            <Text variant="eyebrow" tone="accent">
              {cat.label}
            </Text>
            <Text variant="title" style={{ textAlign: 'center' }} numberOfLines={2}>
              {txn.merchant}
            </Text>
            <Money amount={txn.amount} currency={txn.currency} variant="hero" tone="accent" />
            <Text variant="body" tone="secondary">
              {[txn.accountLabel, `${dayLabel(txn.occurredAt)}, ${time(txn.occurredAt)}`].filter(Boolean).join(' · ')}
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
          <Empty title="Inbox zero" body="Every transaction is split or marked personal." action={<Button title="Done" size="md" variant="white" onPress={() => router.back()} />} />
        </Animated.View>
      ) : (
        <>
          <View style={{ flex: 1, padding: 20, justifyContent: 'center' }}>
            <SwipeCard key={current.id} txn={current} suggestion={suggestion} onSplit={() => split(current)} onPersonal={() => personal(current)} />
          </View>
          <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), gap: 10 }}>
            <Button
              testID="review-split"
              title={suggestion ? `Split with ${suggestion.groupName}` : 'Split…'}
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
                  toast('Ignored. Not counted as spend.')
                }}
              />
            </View>
            <Text variant="caption" style={{ textAlign: 'center' }}>
              Swipe right to split, left if it’s yours
            </Text>
          </View>
        </>
      )}
    </View>
  )
}
