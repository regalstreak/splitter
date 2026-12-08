// Polyfills must run before expo-router evaluates any route module (they import LiveStore).
import './src/polyfill.ts'
import 'expo-router/entry'
