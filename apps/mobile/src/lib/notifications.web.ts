/**
 * Web build: no push notifications yet (the split-from-notification flow is a phone feature).
 * Same exports as notifications.ts so callers don't branch.
 */
export const ACTION = { splitSuggested: 'split_suggested', splitCustom: 'split_custom', personal: 'personal', settle: 'settle' } as const

export const registerCategories = async (_groups: { id: string; name: string }[]) => {}

export const ensureAndroidChannel = async () => {}

export type PushRegistration = { status: 'granted' | 'denied' | 'undetermined'; token?: string; reason?: string }

export const registerForPush = async (_ask: boolean): Promise<PushRegistration> => ({ status: 'denied', reason: 'Notifications are available in the phone app.' })

export const useNotificationRouting = () => {}
