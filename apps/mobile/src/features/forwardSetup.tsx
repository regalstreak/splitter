import { Ionicons } from '@expo/vector-icons'
import { gmailBankQuery } from '@splitter/core'
import * as Clipboard from 'expo-clipboard'
import { useState, type ReactNode } from 'react'
import { Alert, Linking, Platform, View } from 'react-native'

import { api, ApiError, type MailStatus } from '../lib/api.ts'
import { relative } from '../lib/dates.ts'
import { kv } from '../lib/prefs.ts'
import { useFeed } from '../lib/spend.ts'
import { fonts, radius, useTheme } from '../theme/index.tsx'
import { toast } from '../ui/layout.tsx'
import { Button, Card, Tap, Text } from '../ui/primitives.tsx'

const BANK_SEARCH = gmailBankQuery()
const COPIED = 'fwd.copied'
const CONFIRMED = 'fwd.confirmed'
const FILTER_OPENED = 'fwd.filterOpened'
/** The server's resetAt that this device's ticks belong to; older ticks are dropped. */
const FLAGS_AT = 'fwd.flagsAt'

const clearLocalTicks = (resetAt: number) => {
  for (const k of [COPIED, CONFIRMED, FILTER_OPENED]) kv.remove(k)
  kv.set(FLAGS_AT, resetAt)
}

/**
 * Gmail web links (desktop Gmail only: the app and mobile site have no forwarding or filters).
 * `authuser` picks the right account when several are signed in.
 */
const gmailUrl = (email: string | null, hash: string) => {
  const who = email && /@(gmail|googlemail)\.com$/i.test(email) ? `?authuser=${encodeURIComponent(email)}` : ''
  return `https://mail.google.com/mail/u/0/${who}#${hash}`
}

const open = (url: string) => (Platform.OS === 'web' ? window.open(url, '_blank', 'noopener') : Linking.openURL(url))

/** Bold words inside a step: the exact labels the user looks for in Gmail. */
const B = ({ children }: { children: ReactNode }) => {
  const t = useTheme()
  return <Text style={{ fontFamily: fonts.textBold, color: t.text }}>{children}</Text>
}

/** An inline link: underlined, key colour, opens in a new tab / the browser. */
const L = ({ href, children }: { href: string; children: ReactNode }) => {
  const t = useTheme()
  return (
    <Text accessibilityRole="link" onPress={() => open(href)} style={{ fontFamily: fonts.textBold, color: t.accent, textDecorationLine: 'underline' }}>
      {children}
    </Text>
  )
}

type State = 'done' | 'active' | 'todo'

const Step = ({ n, title, state, last, keepOpen, children }: { n: number; title: string; state: State; last?: boolean; keepOpen?: boolean; children?: ReactNode }) => {
  const t = useTheme()
  const done = state === 'done'
  const active = state === 'active'
  return (
    <View style={{ flexDirection: 'row', gap: 14 }}>
      <View style={{ alignItems: 'center' }}>
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: done ? t.accent : active ? t.accentSoft : t.surface2,
            borderWidth: active ? 1.5 : 0,
            borderColor: t.accent,
          }}
        >
          {done ? (
            <Ionicons name="checkmark" size={16} color={t.accentText} />
          ) : (
            <Text variant="label" style={{ color: active ? t.accent : t.textTertiary }}>
              {n}
            </Text>
          )}
        </View>
        {last ? null : <View style={{ width: 2, flex: 1, minHeight: 16, marginVertical: 4, borderRadius: 1, backgroundColor: done ? t.accent : t.border }} />}
      </View>
      <View style={{ flex: 1, gap: 10, paddingBottom: last ? 0 : 22, paddingTop: 3 }}>
        <Text variant="bodyStrong" style={{ color: state === 'todo' ? t.textTertiary : t.text }}>
          {title}
        </Text>
        {state === 'done' && !keepOpen ? null : children}
      </View>
    </View>
  )
}

/** Bullet line inside a step. */
const Do = ({ children }: { children: ReactNode }) => {
  const t = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Text variant="body" style={{ color: t.textTertiary }}>
        •
      </Text>
      <Text variant="body" tone="secondary" style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  )
}

/**
 * Gmail forwarding as a checklist: copy the address → add it in Gmail → confirm → filter.
 * Each step ticks itself off from what we can see (confirmation mail arrived, first forwarded
 * alert imported) or from the user's own taps.
 */
export const ForwardSetup = ({ status, email }: { status: MailStatus; email: string | null }) => {
  const t = useTheme()
  const feed = useFeed()
  const [, bump] = useState(0)
  const mark = (key: string) => {
    kv.set(key, true)
    bump((n) => n + 1)
  }

  // A reset made on another device also clears this device's ticks.
  const resetAt = status.forwarding.resetAt ?? 0
  if (resetAt > kv.get(FLAGS_AT, 0)) clearLocalTicks(resetAt)

  const seenAt = status.forwarding.seenAt ?? 0
  const working = seenAt > resetAt || feed.some((x) => x.txn?.source === 'forward' && (x.txn.createdAt ?? 0) > resetAt)
  const confirmation = status.forwarding.confirmation
  const copied = working || Boolean(confirmation) || kv.get(COPIED, false)
  const added = working || Boolean(confirmation)
  const confirmed = working || kv.get(CONFIRMED, false)
  const filterOpened = kv.get(FILTER_OPENED, false)
  const steps = [copied, added, confirmed, working]
  const current = steps.indexOf(false)
  const state = (i: number): State => (steps[i] ? 'done' : i === current ? 'active' : 'todo')

  const copyAddress = async () => {
    await Clipboard.setStringAsync(status.forwarding.address)
    toast('Address copied')
    mark(COPIED)
  }

  return (
    <Card style={{ gap: 18 }}>
      {working ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radius.md, backgroundColor: t.accentSoft }}>
          <Ionicons name="checkmark-circle" size={20} color={t.accent} />
          <Text variant="body" style={{ flex: 1 }}>
            Forwarding works. New bank alerts show up here within seconds.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: radius.md, backgroundColor: t.surface2 }}>
            <Ionicons name="desktop-outline" size={18} color={t.textSecondary} style={{ marginTop: 2 }} />
            <Text variant="body" tone="secondary" style={{ flex: 1 }}>
              <B>Do this on a computer.</B> The Gmail app and Gmail’s phone site can’t set up forwarding. Open <B>gosplitter.com</B> on your computer, or on a
              phone open Gmail in Chrome and turn on <B>Desktop site</B> from the ⋮ menu.
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: radius.md, backgroundColor: t.surface2 }}>
            <Ionicons name="shield-checkmark-outline" size={18} color={t.textSecondary} style={{ marginTop: 2 }} />
            <Text variant="body" tone="secondary" style={{ flex: 1 }}>
              <B>Only your bank alerts are forwarded.</B> Gmail sends a copy of just the emails that match the filter in step 4. Everything else stays private, and
              the originals stay in your inbox.
            </Text>
          </View>
        </View>
      )}

      <View>
        <Step n={1} title={copied ? 'Your Splitter address' : 'Copy your Splitter address'} state={state(0)} keepOpen>
          <Tap
            onPress={copyAddress}
            accessibilityLabel="Copy forwarding address"
            style={{ padding: 14, borderRadius: radius.md, backgroundColor: t.surface2, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <Text variant="label" style={{ flex: 1 }} selectable numberOfLines={1}>
              {status.forwarding.address}
            </Text>
            <Ionicons name="copy-outline" size={18} color={t.textSecondary} />
          </Tap>
        </Step>

        <Step n={2} title="Add it in Gmail" state={state(1)}>
          <Do>
            Open <L href={gmailUrl(email, 'settings/fwdandpop')}>Gmail forwarding settings</L>
          </Do>
          <Do>
            Click <B>Add a forwarding address</B>, paste your Splitter address, then <B>Next</B> → <B>Proceed</B> → <B>OK</B>
          </Do>
          <Do>
            Reload Gmail and open the forwarding settings again. Gmail doesn’t update that page by itself, so the new address and its verification box only show after a reload.
          </Do>
          <Do>
            Keep <B>Disable forwarding</B> selected on that page. That stops Gmail forwarding all your mail; the filter in step 4 forwards only bank alerts.
          </Do>
          {current === 1 ? (
            <Text variant="caption" tone="tertiary">
              This step ticks itself off when Gmail’s confirmation email reaches Splitter. If Gmail says <B>Invalid forwarding address</B>, the address isn’t
              confirmed yet: pick <B>Disable forwarding</B>, save, and finish step 3 first.
            </Text>
          ) : null}
        </Step>

        <Step n={3} title="Confirm forwarding" state={state(2)}>
          {confirmation ? (
            <>
              <Text variant="body" tone="secondary">
                Gmail’s confirmation arrived {relative(confirmation.received_at)}. Confirm it so Gmail lets the filter forward.
              </Text>
              {confirmation.link ? (
                <Button
                  title="Confirm forwarding"
                  icon="checkmark-circle"
                  size="md"
                  onPress={() => {
                    open(confirmation.link!)
                    mark(CONFIRMED)
                  }}
                />
              ) : null}
              <Text variant="caption" tone="tertiary">
                Or type code <B>{confirmation.code}</B> in Gmail’s forwarding settings and click <B>Verify</B>.
              </Text>
              {confirmation.link ? null : <Button title="I’ve verified it" size="md" variant="secondary" onPress={() => mark(CONFIRMED)} />}
            </>
          ) : (
            <Text variant="body" tone="tertiary">
              Waiting for Gmail’s confirmation email… Nothing after a minute? Reload Gmail, open the forwarding settings and click <B>Resend email</B> next to
              your Splitter address. If it isn’t listed there, add it again.
            </Text>
          )}
        </Step>

        <Step n={4} title="Forward only bank alerts" state={state(3)} last>
          <Do>
            Open <L href={gmailUrl(email, `search/${encodeURIComponent(BANK_SEARCH)}`)}>your bank alerts in Gmail</L> (the search is filled in for you)
          </Do>
          <Do>
            Click the <Ionicons name="options-outline" size={18} color={t.text} /> icon at the right end of Gmail’s search bar
          </Do>
          <Do>
            Click <B>Create filter</B>, tick <B>Forward it to</B>, pick your Splitter address, then <B>Create filter</B>
          </Do>
          <Text variant="caption" tone="tertiary">
            From now on Gmail forwards a copy of each new bank alert to Splitter. Nothing else is forwarded, and nothing leaves your inbox.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Button
              title={filterOpened ? 'Open again' : 'Open bank search'}
              icon="open-outline"
              size="md"
              variant={current === 3 ? 'primary' : 'secondary'}
              style={{ flexGrow: 1 }}
              onPress={() => {
                open(gmailUrl(email, `search/${encodeURIComponent(BANK_SEARCH)}`))
                mark(FILTER_OPENED)
              }}
            />
            <Button
              title="Copy search"
              style={{ flexGrow: 1 }}
              icon="copy-outline"
              size="md"
              variant="secondary"
              onPress={async () => {
                await Clipboard.setStringAsync(BANK_SEARCH)
                toast('Bank search copied')
              }}
            />
          </View>
          {filterOpened ? (
            <Text variant="caption" tone="tertiary">
              Done? This ticks itself off when the first email from your bank comes through the filter. Any bank email counts, even an OTP.
            </Text>
          ) : null}
        </Step>
      </View>

    </Card>
  )
}

/**
 * Its own section under the setup, so it isn't the next thing to tap after step 4: stopping
 * forwarding (in Gmail) and starting over with a fresh address.
 */
export const ForwardReset = ({ email, onChanged }: { email: string | null; onChanged: () => void }) => {
  const [busy, setBusy] = useState(false)
  const startOver = async () => {
    setBusy(true)
    try {
      const r = await api.forwardingReset()
      clearLocalTicks(r.resetAt)
      toast('New address ready. Start again from step 1.')
      onChanged()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not reset. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const confirmStartOver = () =>
    Alert.alert(
      'Start setup over?',
      'You’ll get a new Splitter address and set it up in Gmail again. Mail sent to your current address will be ignored, so remove it and its filter from Gmail. Transactions already imported stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start over', onPress: startOver },
      ],
    )

  return (
    <Card style={{ gap: 12 }}>
      <Text variant="body" tone="secondary">
        To stop forwarding, delete the filter and remove your Splitter address in{' '}
        <L href={gmailUrl(email, 'settings/fwdandpop')}>Gmail forwarding settings</L>.
      </Text>
      <Text variant="body" tone="secondary">
        Removed it and want to set it up again? Start over to get a new address and go through the steps again.
      </Text>
      <Button title="Start over with a new address" icon="refresh-outline" size="md" variant="secondary" loading={busy} onPress={confirmStartOver} />
    </Card>
  )
}
