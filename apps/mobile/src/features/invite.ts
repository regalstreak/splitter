import { Share } from 'react-native'

import { api } from '../lib/api.ts'
import { toast } from '../ui/layout.tsx'

export const shareInvite = async (groupId: string, name: string) => {
  try {
    const invite = await api.invite(groupId, name)
    await Share.share({ message: `Join “${name}” on Splitter to split expenses with me: ${invite.url}\n\nOr enter code ${invite.code} in the app.` })
  } catch (e) {
    toast((e as Error).message, 'alert-circle')
  }
}
