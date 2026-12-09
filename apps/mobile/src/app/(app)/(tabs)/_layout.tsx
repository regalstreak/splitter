import { Ionicons } from '@expo/vector-icons'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import * as Haptics from 'expo-haptics'
import { LinearGradient } from 'expo-linear-gradient'
import { router, Tabs } from 'expo-router'
import { Pressable, Text as RNText, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { fonts, useTheme } from '../../../theme/index.tsx'
import { Tap } from '../../../ui/primitives.tsx'

const ICONS: Record<string, [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]> = {
  index: ['wallet', 'wallet-outline'],
  groups: ['people', 'people-outline'],
  insights: ['pie-chart', 'pie-chart-outline'],
  me: ['person-circle', 'person-circle-outline'],
}

/** Chrome is white: active white, inactive white at 45%. */
const TabItem = ({ name, label, focused, onPress }: { name: string; label: string; focused: boolean; onPress: () => void }) => {
  const [active, inactive] = ICONS[name] ?? ['ellipse', 'ellipse-outline']
  const color = focused ? '#FFFFFF' : 'rgba(255,255,255,0.45)'
  return (
    <Pressable
      testID={`tab-${name}`}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: focused }}
      onPress={() => {
        Haptics.selectionAsync()
        onPress()
      }}
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', height: 56, gap: 4 }}
    >
      <Ionicons name={focused ? active : inactive} size={24} color={color} />
      <RNText style={{ fontSize: 10.5, color, fontFamily: focused ? fonts.textBold : fonts.textMedium }}>{label}</RNText>
    </Pressable>
  )
}

const TabBar = ({ state, descriptors, navigation }: BottomTabBarProps) => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const items = state.routes.map((route, index) => (
    <TabItem
      key={route.key}
      name={route.name}
      label={(descriptors[route.key]?.options.title as string) ?? route.name}
      focused={state.index === index}
      onPress={() => {
        const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
        if (state.index !== index && !event.defaultPrevented) navigation.navigate(route.name)
      }}
    />
  ))
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
      {/* content fades into the ground behind the bar */}
      <LinearGradient pointerEvents="none" colors={[`${t.bg}00`, `${t.bg}E6`, t.bg]} locations={[0, 0.45, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 120 + insets.bottom }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: Math.max(insets.bottom - 6, 8) }}>
        {items.slice(0, 2)}
        <View style={{ width: 76, alignItems: 'center' }}>
          <Tap
            testID="add-expense-fab"
            accessibilityRole="button"
            accessibilityLabel="Add expense"
            haptic="medium"
            scaleTo={0.92}
            onPress={() => router.push('/expense/new')}
            style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="add" size={28} color="#1C1C1C" />
          </Tap>
        </View>
        {items.slice(2)}
      </View>
    </View>
  )
}

export default function TabsLayout() {
  const t = useTheme()
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.bg }, animation: 'fade' }}>
      <Tabs.Screen name="index" options={{ title: 'Spend' }} />
      <Tabs.Screen name="groups" options={{ title: 'Groups' }} />
      <Tabs.Screen name="insights" options={{ title: 'Insights' }} />
      <Tabs.Screen name="me" options={{ title: 'You' }} />
    </Tabs>
  )
}
