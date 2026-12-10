import * as WebBrowser from 'expo-web-browser'
import type { StyleProp, TextStyle } from 'react-native'

import { API_URL } from '../lib/config.ts'
import { Text } from '../ui/primitives.tsx'

/** Opens a page the server hosts (privacy policy, terms) in the in-app browser / a new tab. */
export const openLegal = (path: '/privacy' | '/terms' | '/delete-account') => WebBrowser.openBrowserAsync(`${API_URL}${path}`).catch(() => {})

const Link = ({ path, children }: { path: '/privacy' | '/terms'; children: string }) => (
  <Text variant="caption" tone="secondary" accessibilityRole="link" onPress={() => openLegal(path)} style={{ textDecorationLine: 'underline' }}>
    {children}
  </Text>
)

/** "By continuing you agree to the Terms and Privacy Policy." with both linked. */
export const AgreeLine = ({ style }: { style?: StyleProp<TextStyle> }) => (
  <Text variant="caption" tone="tertiary" style={style}>
    By continuing you agree to the <Link path="/terms">Terms</Link> and <Link path="/privacy">Privacy Policy</Link>. Bank emails are read only to find transactions.
  </Text>
)

/** Footer links for settings. */
export const LegalFooter = () => (
  <Text variant="caption" tone="tertiary" style={{ textAlign: 'center', marginTop: 28 }}>
    <Link path="/privacy">Privacy Policy</Link> · <Link path="/terms">Terms</Link>
  </Text>
)
