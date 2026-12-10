import { useEffect, useMemo, useState } from 'react'
import { Modal, Pressable, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { startOfDay } from '../lib/dates.ts'
import { radius, useTheme } from '../theme/index.tsx'
import { Button, IconButton, Text } from './primitives.tsx'

const DAY = 86_400_000
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

/** "12 Mar – 3 Apr", "12 – 18 Mar", "12 Mar" (adds the year when it isn't this year). */
export const rangeLabel = (start: number, endExclusive: number) => {
  const a = new Date(start)
  const b = new Date(endExclusive - 1)
  const thisYear = new Date().getFullYear()
  const fmt = (d: Date, month: boolean, year: boolean) =>
    d.toLocaleDateString('en-IN', { day: 'numeric', ...(month ? { month: 'short' } : {}), ...(year ? { year: 'numeric' } : {}) })
  if (startOfDay(start) === startOfDay(endExclusive - 1)) return fmt(a, true, a.getFullYear() !== thisYear)
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
  const showYear = a.getFullYear() !== thisYear || b.getFullYear() !== thisYear
  return `${fmt(a, !sameMonth, showYear && a.getFullYear() !== b.getFullYear())} – ${fmt(b, true, showYear)}`
}

const firstOfMonth = (ms: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}
const addMonths = (ms: number, n: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()
}

/** The days of a month as a Monday-first grid (nulls pad the first week). */
const monthGrid = (month: number) => {
  const d = new Date(month)
  const lead = (d.getDay() + 6) % 7
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const cells: (number | null)[] = Array.from({ length: lead }, () => null)
  for (let i = 1; i <= days; i++) cells.push(new Date(d.getFullYear(), d.getMonth(), i).getTime())
  while (cells.length % 7) cells.push(null)
  return cells
}

/**
 * A calendar sheet. Range mode: tap the first day, then the last; returns [start, endExclusive).
 * Single mode: tapping a day picks it straight away (start = that day's midnight).
 */
export const RangePicker = ({
  visible,
  initial,
  onClose,
  onApply,
  single = false,
  title,
}: {
  visible: boolean
  initial: { start: number; end: number } | null
  onClose: () => void
  onApply: (start: number, endExclusive: number) => void
  single?: boolean
  title?: string
}) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const wide = useWindowDimensions().width >= 700
  const today = startOfDay(Date.now())
  const [start, setStart] = useState<number | null>(null)
  const [end, setEnd] = useState<number | null>(null)
  const [month, setMonth] = useState(firstOfMonth(today))

  // Each time it opens, start from the current selection.
  useEffect(() => {
    if (!visible) return
    const s = initial ? startOfDay(initial.start) : null
    const e = initial && Number.isFinite(initial.end) ? startOfDay(initial.end - 1) : initial ? today : null
    setStart(s)
    setEnd(e)
    setMonth(firstOfMonth(e ?? today))
  }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps

  const cells = useMemo(() => monthGrid(month), [month])
  const canNext = addMonths(month, 1) <= today

  const pick = (day: number) => {
    if (single) {
      setStart(day)
      setEnd(day)
      onApply(day, day + DAY)
      return
    }
    if (start === null || end !== null) {
      setStart(day)
      setEnd(null)
    } else if (day < start) {
      setStart(day)
    } else {
      setEnd(day)
    }
  }

  const summary =
    start === null ? 'Pick the first day' : end === null ? `${rangeLabel(start, start + DAY)} · now pick the last day` : rangeLabel(start, end + DAY)
  const monthTitle = new Date(month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', alignItems: 'center' }}>
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.overlay }}
        />
        <View
          style={{
            width: '100%',
            maxWidth: 420,
            backgroundColor: t.bgElevated,
            borderRadius: wide ? radius.xl : 0,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            padding: 20,
            paddingBottom: 20 + (wide ? 0 : insets.bottom),
            gap: 16,
          }}
        >
          {title ? (
            <Text variant="eyebrow" tone="accent">
              {title}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text variant="heading" style={{ flex: 1 }}>
              {monthTitle}
            </Text>
            <IconButton icon="chevron-back" label="Previous month" tone="solid" size={36} onPress={() => setMonth(addMonths(month, -1))} />
            <IconButton icon="chevron-forward" label="Next month" tone="solid" size={36} onPress={() => canNext && setMonth(addMonths(month, 1))} />
          </View>

          <View>
            <View style={{ flexDirection: 'row' }}>
              {WEEKDAYS.map((w, i) => (
                <Text key={i} variant="caption" tone="tertiary" style={{ flex: 1, textAlign: 'center', paddingBottom: 6 }}>
                  {w}
                </Text>
              ))}
            </View>
            {Array.from({ length: cells.length / 7 }, (_, row) => (
              <View key={row} style={{ flexDirection: 'row' }}>
                {cells.slice(row * 7, row * 7 + 7).map((day, i) => {
                  if (day === null) return <View key={i} style={{ flex: 1, height: 44 }} />
                  const future = day > today
                  const isStart = day === start
                  const isEnd = day === end || (end === null && isStart)
                  const inside = start !== null && end !== null && day > start && day < end
                  const edge = isStart || isEnd
                  // the band joining the two ends runs behind the circles
                  const bandLeft = (inside || (isEnd && end !== null && end !== start)) && i > 0
                  const bandRight = (inside || (isStart && end !== null && end !== start)) && i < 6
                  return (
                    <Pressable
                      key={i}
                      disabled={future}
                      onPress={() => pick(day)}
                      accessibilityRole="button"
                      accessibilityLabel={new Date(day).toDateString()}
                      accessibilityState={{ selected: edge || inside, disabled: future }}
                      style={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' }}
                    >
                      {bandLeft ? <View style={{ position: 'absolute', left: 0, right: '50%', top: 5, bottom: 5, backgroundColor: t.accentSoft }} /> : null}
                      {bandRight ? <View style={{ position: 'absolute', left: '50%', right: 0, top: 5, bottom: 5, backgroundColor: t.accentSoft }} /> : null}
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: edge ? t.accent : 'transparent',
                          borderWidth: day === today && !edge ? 1 : 0,
                          borderColor: t.borderStrong,
                        }}
                      >
                        <Text variant="label" style={{ color: edge ? t.accentText : future ? t.textTertiary : t.text, opacity: future ? 0.5 : 1 }}>
                          {new Date(day).getDate()}
                        </Text>
                      </View>
                    </Pressable>
                  )
                })}
              </View>
            ))}
          </View>

          {single ? (
            <Button title="Cancel" variant="secondary" size="md" onPress={onClose} />
          ) : (
            <>
              <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
                {summary}
              </Text>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button title="Cancel" variant="secondary" size="md" style={{ flex: 1 }} onPress={onClose} />
                <Button
                  title="Apply"
                  size="md"
                  style={{ flex: 1 }}
                  disabled={start === null}
                  onPress={() => {
                    if (start === null) return
                    onApply(start, (end ?? start) + DAY)
                  }}
                />
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  )
}
