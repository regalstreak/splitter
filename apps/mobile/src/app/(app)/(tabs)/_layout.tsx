import { Ionicons } from '@expo/vector-icons'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { BlurView } from 'expo-blur'
import * as Haptics from 'expo-haptics'
import { router, Tabs } from 'expo-router'
import { Pressable, View } from 'react-native'
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useTheme } from '../../../theme/index.tsx'
import { Tap, Text } from '../../../ui/primitives.tsx'

const ICONS: Record<string, [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]> = {
  index: ['home', 'home-outline'],
  groups: ['people', 'people-outline'],
  spend: ['pie-chart', 'pie-chart-outline'],
  me: ['person-circle', 'person-circle-outline'],
}

const TabItem = ({ name, label, focused, onPress }: { name: string; label: string; focused: boolean; onPress: () => void }) => {
  const t = useTheme()
  const [active, inactive] = ICONS[name] ?? ['ellipse', 'ellipse-outline']
  const style = useAnimatedStyle(() => ({ transform: [{ scale: withSpring(focused ? 1 : 0.92, { damping: 14 }) }] }))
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
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', height: 58 }}
    >
      <Animated.View style={[{ alignItems: 'center', gap: 3 }, style]}>
        <Ionicons name={focused ? active : inactive} size={23} color={focused ? t.text : t.textTertiary} />
        <Text variant="caption" style={{ fontSize: 10.5, color: focused ? t.text : t.textTertiary, fontWeight: focused ? '700' : '500' }}>
          {label}
        </Text>
      </Animated.View>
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
    <View style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12) }}>
      <View
        style={{
          borderRadius: 30,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: t.borderStrong,
          shadowColor: '#000',
          shadowOpacity: t.scheme === 'dark' ? 0.5 : 0.12,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: 10 },
        }}
      >
        <BlurView intensity={40} tint={t.scheme === 'dark' ? 'dark' : 'light'} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.tabBar, paddingHorizontal: 6 }}>
          {items.slice(0, 2)}
          <View style={{ width: 72, alignItems: 'center' }}>
            <Tap
              testID="add-expense-fab"
              accessibilityRole="button"
              accessibilityLabel="Add expense"
              haptic="medium"
              scaleTo={0.9}
              onPress={() => router.push('/expense/new')}
              style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="add" size={30} color={t.accentText} />
            </Tap>
          </View>
          {items.slice(2)}
        </BlurView>
      </View>
    </View>
  )
}

export default function TabsLayout() {
  const t = useTheme()
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.bg }, animation: 'shift' }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="groups" options={{ title: 'Groups' }} />
      <Tabs.Screen name="spend" options={{ title: 'Spend' }} />
      <Tabs.Screen name="me" options={{ title: 'You' }} />
    </Tabs>
  )
}
