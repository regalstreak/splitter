import { useState } from 'react'
import { View } from 'react-native'

import { JoinFlow } from '../../../features/join.tsx'
import { Header } from '../../../ui/layout.tsx'
import { Button, Input, Text } from '../../../ui/primitives.tsx'

export default function JoinWithCode() {
  const [code, setCode] = useState('')
  const [submitted, setSubmitted] = useState<string | null>(null)
  return (
    <View style={{ flex: 1 }}>
      <Header modal title="Join a group" />
      {submitted ? (
        <JoinFlow code={submitted} />
      ) : (
        <View style={{ padding: 20, gap: 16 }}>
          <Text variant="label" tone="secondary">
            Enter the 8-character code from your invite link.
          </Text>
          <Input
            testID="join-code"
            value={code}
            onChangeText={(v) => setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            placeholder="AB12CD34"
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            style={{ fontSize: 24, letterSpacing: 4, textAlign: 'center', height: 64 }}
          />
          <Button testID="join-submit" title="Join" icon="enter-outline" disabled={code.length < 6} onPress={() => setSubmitted(code)} />
        </View>
      )}
    </View>
  )
}
