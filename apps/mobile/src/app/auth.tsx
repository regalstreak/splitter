import { Redirect } from 'expo-router'

/** Landing route for splitter://auth?… redirects (handled by WebBrowser.openAuthSessionAsync). */
export default function AuthRedirect() {
  return <Redirect href="/" />
}
