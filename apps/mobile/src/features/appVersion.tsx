import * as Updates from 'expo-updates'
import { useEffect, useState } from 'react'
import { Linking, Platform, View } from 'react-native'

import { APK_URL, checkNativeUpdate, fetchOtaNow, restartToUpdate, versionInfo } from '../lib/updates.ts'
import { useTheme } from '../theme/index.tsx'
import { toast } from '../ui/layout.tsx'
import { Button, Divider, Row, SectionHeader, Tile } from '../ui/primitives.tsx'

const short = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/**
 * Me → App: which version is running, and the two ways it updates. Over-the-air bundles download in
 * the background (restart to apply); a new APK is needed only when the native app changed.
 */
export const AppVersionSection = () => {
  const t = useTheme()
  const v = versionInfo()
  const { isUpdatePending } = Updates.useUpdates()
  const [nativeUpdate, setNativeUpdate] = useState<{ version: string } | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    checkNativeUpdate().then(setNativeUpdate)
  }, [])

  if (Platform.OS === 'web') return null

  const check = async () => {
    setChecking(true)
    try {
      const [ota, native] = await Promise.all([fetchOtaNow().catch(() => false), checkNativeUpdate()])
      setNativeUpdate(native)
      if (!ota && !native) toast('You’re on the latest version', 'checkmark-circle')
    } finally {
      setChecking(false)
    }
  }

  const subtitle = [`Build ${v.build}`, v.ota ? `update ${v.ota} · ${v.otaDate ? short(v.otaDate) : ''}` : 'no updates applied yet', v.channel].filter(Boolean).join(' · ')

  return (
    <>
      <SectionHeader title="App" />
      <View>
        <Row
          testID="app-version"
          left={<Tile icon="information-circle-outline" size={40} />}
          title={`Splitter ${v.native}`}
          subtitle={subtitle}
          right={isUpdatePending || nativeUpdate ? null : <Button title={checking ? 'Checking…' : 'Check'} size="sm" variant="secondary" onPress={check} disabled={checking} />}
        />
        {isUpdatePending ? (
          <>
            <Divider inset={54} />
            <Row
              left={<Tile icon="refresh" size={40} />}
              title="Update ready"
              subtitle="Restart to apply · takes a second"
              right={<Button title="Restart" size="sm" onPress={() => restartToUpdate()} />}
            />
          </>
        ) : null}
        {nativeUpdate ? (
          <>
            <Divider inset={54} />
            <Row
              left={<Tile icon="download-outline" size={40} />}
              title={`Splitter ${nativeUpdate.version} is out`}
              subtitle="Install the new app over this one · your data stays"
              right={<Button title="Get it" size="sm" onPress={() => Linking.openURL(APK_URL)} />}
            />
          </>
        ) : null}
      </View>
    </>
  )
}

