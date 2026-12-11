import { formatMoney } from '@splitter/core'
import { userScope, type Txn } from '@splitter/schema'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'

import { toast } from '../ui/layout.tsx'
import { importTxn, pullInbox, setTxnStatus, splitTxnEqually } from './actions.ts'
import { api, type InboxTxn } from './api.ts'
import { usePrefs } from './prefs.ts'
import { useSession } from './session.ts'

import { getUserStore } from './stores.ts'
import { getRow, scheduleSync, syncNow, userSmall } from './data.ts'

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
})

export const ACTION = { splitSuggested: 'split_suggested', splitCustom: 'split_custom', personal: 'personal', settle: 'settle' } as const

/**
 * iOS/Android action buttons are fixed per category, so every group gets its own category
 * ("txn_<groupId>") whose first button reads "Split with <group>". The server picks the
 * category based on learned merchant → group hints.
 */
export const registerCategories = async (groups: { id: string; name: string }[]) => {
  const personal = { identifier: ACTION.personal, buttonTitle: 'Personal', options: { opensAppToForeground: false } }
  const custom = { identifier: ACTION.splitCustom, buttonTitle: 'Split…', options: { opensAppToForeground: true } }
  await Notifications.setNotificationCategoryAsync('txn', [custom, personal])
  await Notifications.setNotificationCategoryAsync('txn_credit', [
    { identifier: ACTION.settle, buttonTitle: 'Mark as settle-up', options: { opensAppToForeground: true } },
    { identifier: ACTION.personal, buttonTitle: 'Not a settle-up', options: { opensAppToForeground: false } },
  ])
  for (const g of groups) {
    await Notifications.setNotificationCategoryAsync(`txn_${g.id}`, [
      { identifier: ACTION.splitSuggested, buttonTitle: `Split with ${g.name}`.slice(0, 40), options: { opensAppToForeground: true } },
      custom,
      personal,
    ])
  }
}

export const ensureAndroidChannel = async () => {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync('transactions', {
    name: 'Transactions',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 120, 80, 120],
    lightColor: '#C8F560',
  })
}

export type PushRegistration = { status: 'granted' | 'denied' | 'undetermined'; token?: string; reason?: string }

export const registerForPush = async (ask: boolean): Promise<PushRegistration> => {
  await ensureAndroidChannel()
  let { status } = await Notifications.getPermissionsAsync()
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status
  usePrefs.getState().set({ notificationsAsked: true })
  if (status !== 'granted') return { status }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId
  if (!projectId) return { status, reason: 'No Expo projectId — run `eas init` to enable remote push.' }
  if (!Device.isDevice && Platform.OS === 'android') return { status, reason: 'Remote push needs a real device or a Google Play emulator image.' }
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
    await api.pushToken(token, Platform.OS)
    return { status, token }
  } catch (e) {
    return { status, reason: String(e) }
  }
}

/** Navigation from a cold start can fire before the navigator mounts; wait for it. */
const navigate = (href: string) => {
  let tries = 0
  const go = () => {
    try {
      router.push(href as never)
    } catch {
      if (tries++ < 20) setTimeout(go, 150)
    }
  }
  setTimeout(go, 350)
}

type TxnPayload = { type: 'txn'; txn: InboxTxn; suggestion?: { groupId: string; groupName: string } | null }

/**
 * Notification payloads are a hint, never the source of truth: the transaction is re-read from
 * the server (or the already-synced local copy) before anything is changed. If neither is
 * available, nothing is written and the user lands on the spend feed instead.
 */
const authoritativeTxn = async (hint: InboxTxn): Promise<InboxTxn | null> => {
  if (typeof hint?.id !== 'string' || !/^mail_[a-f0-9]{24}$/.test(hint.id)) return null
  try {
    return (await api.inboxItem(hint.id)).txn
  } catch {
    const uid = useSession.getState().session?.userId
    const local = uid ? await getRow<Txn>(userScope(uid), 'transactions', hint.id) : undefined
    return local ? ({ ...hint, ...local } as InboxTxn) : null
  }
}

type GroupPayload = { type: 'group'; groupId: string; recordId?: string }

const handleResponse = async (response: Notifications.NotificationResponse) => {
  const data = response.notification.request.content.data as unknown as TxnPayload | GroupPayload | undefined
  if (data?.type === 'group') {
    if (typeof data.groupId === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(data.groupId)) {
      void syncNow()
      navigate(`/group/${data.groupId}`)
    }
    return
  }
  if (data?.type !== 'txn' || !data.txn) return
  const txn = await authoritativeTxn(data.txn)
  if (!txn) {
    navigate('/')
    return
  }
  const userStore = await getUserStore()
  importTxn(userStore, txn)
  pullInbox().catch(() => {})
  // Only suggest groups the user actually belongs to.
  if (data.suggestion && !userSmall().groups.some((g) => g.id === data.suggestion!.groupId)) data.suggestion = null
  switch (response.actionIdentifier) {
    case ACTION.splitSuggested: {
      if (!data.suggestion) break
      try {
        const r = await splitTxnEqually({ ...txn, category: txn.category }, data.suggestion.groupId)
        toast(`Split with ${r.groupName} · your share ${formatMoney(r.myShare, txn.currency)}`)
        navigate(`/group/${data.suggestion.groupId}`)
      } catch (e) {
        toast((e as Error).message, 'alert-circle')
        navigate(`/expense/new?txnId=${txn.id}`)
      }
      return
    }
    case ACTION.personal:
      setTxnStatus(userStore, txn.id, 'personal')
      return
    case ACTION.settle:
      navigate(`/txn/${txn.id}`)
      return
    case ACTION.splitCustom:
      navigate(`/expense/new?txnId=${txn.id}`)
      return
    default:
      navigate(`/txn/${txn.id}`)
  }
}

/**
 * Responses are captured at module load (imported from the app entry) so cold starts from a
 * notification tap/action are never missed, then processed once the signed-in tree is ready.
 */
const queue: Notifications.NotificationResponse[] = []
const seen = new Set<string>()
let drain: (() => void) | null = null
const enqueue = (r: Notifications.NotificationResponse | null | undefined) => {
  if (!r) return
  const key = `${r.notification.request.identifier}:${r.actionIdentifier}`
  if (seen.has(key)) return
  seen.add(key)
  queue.push(r)
  drain?.()
}
Notifications.addNotificationResponseReceivedListener(enqueue)
Notifications.getLastNotificationResponseAsync()
  .then(enqueue)
  .catch(() => {})

/** Mount once when signed in: handles taps / action buttons (incl. cold start). */
export const useNotificationRouting = () => {
  const last = Notifications.useLastNotificationResponse()
  useEffect(() => enqueue(last), [last])

  useEffect(() => {
    drain = () => {
      while (queue.length) {
        const r = queue.shift()!
        handleResponse(r)
          .catch((e) => console.warn('notification action failed', e))
          .finally(() => Notifications.clearLastNotificationResponse())
      }
    }
    drain()
    return () => {
      drain = null
    }
  }, [])

  // A push means the server just parsed a transaction: fetch it now (lib/inbox.ts polls otherwise).
  useEffect(() => {
    const received = Notifications.addNotificationReceivedListener(() => {
      pullInbox().catch(() => {})
      // a friend changed a group: fetch it now rather than at the next poll
      scheduleSync(0)
    })
    return () => received.remove()
  }, [])
}
