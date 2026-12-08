import { deletePushToken, getPushTokens } from './db.ts'
import type { Env } from './env.ts'

export type PushMessage = {
  title: string
  body: string
  data: Record<string, unknown>
  categoryId?: string
  /** Android notification channel (created by the app). */
  channelId?: string
}

type ExpoTicket = { status: 'ok' | 'error'; id?: string; message?: string; details?: { error?: string } }

/** Send via Expo's push service (APNs + FCM). Returns number of devices notified. */
export const sendPush = async (env: Env, userId: string, msg: PushMessage): Promise<number> => {
  const tokens = await getPushTokens(env, userId)
  const expoTokens = tokens.filter((t) => t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['))
  if (expoTokens.length === 0) return 0
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify(
      expoTokens.map((to) => ({
        to,
        title: msg.title,
        body: msg.body,
        data: msg.data,
        sound: 'default',
        priority: 'high',
        channelId: msg.channelId ?? 'transactions',
        ...(msg.categoryId ? { categoryId: msg.categoryId } : {}),
      })),
    ),
  })
  if (!res.ok) {
    console.error('expo push failed', res.status, await res.text())
    return 0
  }
  const { data } = (await res.json()) as { data: ExpoTicket[] }
  let ok = 0
  await Promise.all(
    data.map(async (ticket, i) => {
      if (ticket.status === 'ok') ok++
      else if (ticket.details?.error === 'DeviceNotRegistered') await deletePushToken(env, expoTokens[i]!)
      else console.error('expo push ticket error', ticket.message)
    }),
  )
  return ok
}
