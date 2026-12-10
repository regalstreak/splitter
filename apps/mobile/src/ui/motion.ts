import { Platform } from 'react-native'
import { Easing, FadeIn, FadeInDown, withDelay, withTiming } from 'react-native-reanimated'

import { motion } from '../theme/tokens.ts'

/** Entrance curve: fast start, long settle, no overshoot. */
export const EASE_OUT = Easing.bezier(0.3, 0.95, 0.85, 1)
export const EASE_IN_OUT = Easing.bezier(0.65, 0, 0.35, 1)
export const EASE_COUNT = Easing.bezier(0.45, 0, 0.4, 1)

/**
 * Fade and rise once, then hold still. `index` staggers siblings by 100 ms (capped so long
 * lists don't crawl). Use `distance` 48 for heroes/headlines and the default 16 for rows.
 */
export const rise = (index = 0, distance: number = motion.riseRow, base = 0) => {
  const delay = base + Math.min(index, 6) * motion.stagger
  // Reanimated on web only runs its predefined layout animations: same timing, fixed distance.
  if (Platform.OS === 'web') return FadeInDown.duration(motion.enter).delay(delay).easing(EASE_OUT)
  return () => {
    'worklet'
    return {
      initialValues: { opacity: 0, transform: [{ translateY: distance }] },
      animations: {
        opacity: withDelay(delay, withTiming(1, { duration: motion.enter, easing: EASE_OUT })),
        transform: [{ translateY: withDelay(delay, withTiming(0, { duration: motion.enter, easing: EASE_OUT })) }],
      },
    }
  }
}

/** Body copy: opacity only, arriving after its headline. */
export const fadeBody = (delay: number = 400) => FadeIn.duration(motion.fade).delay(delay)
