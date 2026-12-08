// Polyfills must run before expo-router evaluates any route module (they import LiveStore).
import './src/polyfill.ts'
// Capture notification taps/actions as early as possible (cold starts).
import './src/lib/notifications.ts'
import { LogBox } from 'react-native'

// Dev-only React warning triggered by LiveStore's query subscriptions while a Suspense boundary resolves.
LogBox.ignoreLogs(["Can't perform a React state update on a component that hasn't mounted yet"])

import 'expo-router/entry'
