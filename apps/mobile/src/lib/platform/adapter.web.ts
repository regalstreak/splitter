// Old local data (LiveStore's browser databases, OPFS) is only ever deleted now.
export const isAndroidWeb = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
const prefix = (userId: string) => `splitter-${userId}-`

/** Delete this account's OPFS databases. Returns false if it must be retried (e.g. still open). */
export const wipeLocalData = async (userId: string) => {
  try {
    const root = await navigator.storage.getDirectory()
    const names: string[] = []
    // @ts-expect-error: async iteration of directory handles isn't in every lib.dom version
    for await (const name of root.keys()) if (String(name).startsWith(prefix(userId))) names.push(String(name))
    for (const name of names) await root.removeEntry(name, { recursive: true })
    return true
  } catch (e) {
    console.warn('local wipe failed; will retry on next launch', e)
    return false
  }
}
