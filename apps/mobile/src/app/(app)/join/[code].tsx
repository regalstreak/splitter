import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'

import { JoinFlow } from '../../../features/join.tsx'
import { Header } from '../../../ui/layout.tsx'

/** Deep link target: splitter://join/<CODE> (and https://<server>/j/<CODE> redirects here). */
export default function JoinFromLink() {
  const { code } = useLocalSearchParams<{ code: string }>()
  return (
    <View style={{ flex: 1 }}>
      <Header title="Join group" />
      <JoinFlow code={code!} />
    </View>
  )
}
