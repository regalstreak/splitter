import * as Clipboard from 'expo-clipboard'
import { useEffect, useState } from 'react'
import { Alert, View } from 'react-native'

import { api } from '../lib/api.ts'
import { relative } from '../lib/dates.ts'
import { useTheme } from '../theme/index.tsx'
import { toast } from '../ui/layout.tsx'
import { Button, Divider, Row, SectionHeader, Text, Tile } from '../ui/primitives.tsx'

type Connections = Awaited<ReturnType<typeof api.connections>>

/**
 * You → AI assistants. The MCP address to paste into Claude / ChatGPT / Cursor ("custom
 * connector"), and the assistants that are connected, each with Disconnect.
 */
export const AssistantsSection = () => {
  const t = useTheme()
  const [data, setData] = useState<Connections | null>(null)
  const load = () =>
    api
      .connections()
      .then(setData)
      .catch(() => {})
  useEffect(() => {
    load()
  }, [])
  if (!data) return null

  const disconnect = (id: string, name: string) =>
    Alert.alert(`Disconnect ${name}?`, 'It loses access to your Splitter right away.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          await api.revokeConnection(id).catch((e) => toast((e as Error).message, 'alert-circle'))
          load()
        },
      },
    ])

  return (
    <>
      <SectionHeader title="AI assistants" />
      <Text variant="body" tone="secondary">
        Ask Claude, ChatGPT or Cursor about your spending, or have them add expenses. Add this address as a custom connector, then sign in when it asks.
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, paddingLeft: 16, paddingRight: 6, height: 52, borderRadius: 14, backgroundColor: t.surface }}>
        <Text testID="mcp-url" variant="label" numberOfLines={1} style={{ flex: 1, fontVariant: ['tabular-nums'] }}>
          {data.mcpUrl}
        </Text>
        <Button
          title="Copy"
          size="sm"
          variant="secondary"
          onPress={async () => {
            await Clipboard.setStringAsync(data.mcpUrl)
            toast('Copied')
          }}
        />
      </View>
      {data.connections.map((c, i) => (
        <View key={c.id} style={{ marginTop: i === 0 ? 8 : 0 }}>
          {i > 0 ? <Divider inset={54} /> : null}
          <Row
            left={<Tile icon="sparkles-outline" size={40} />}
            title={c.name}
            subtitle={[c.domain, c.canChange ? 'Can make changes' : 'Read only', c.connectedAt ? `connected ${relative(c.connectedAt)}` : null].filter(Boolean).join(' · ')}
            right={<Button title="Disconnect" size="sm" variant="secondary" onPress={() => disconnect(c.id, c.name)} />}
          />
        </View>
      ))}
    </>
  )
}
