/**
 * Links opened from outside the app (iOS / Android). `splitter://join/<code>` (the invite page's
 * "Open in the app") would land on a signed-in-only screen and be lost for someone who hasn't
 * signed up yet, so send it through /invite/<code>, which holds on to it across sign-up.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const invite = /(?:^|[/:])join\/([A-Za-z0-9]{4,16})(?:[/?#]|$)/.exec(path)
  return invite ? `/invite/${invite[1]}` : path
}
