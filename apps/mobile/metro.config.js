// Expo's default Metro config auto-detects the pnpm workspace (packages/*).
const { getDefaultConfig } = require('expo/metro-config')
const path = require('node:path')

const config = getDefaultConfig(__dirname)

// nanoid (used by LiveStore) only exposes its browser build via the "browser" export condition;
// Metro's React Native conditions would otherwise pick the Node build (which imports node:crypto).
const defaultResolve = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'nanoid' || moduleName.startsWith('nanoid/')) {
    const resolved = (defaultResolve ?? context.resolveRequest)(context, moduleName, platform)
    if (resolved.type === 'sourceFile' && resolved.filePath.endsWith(`${path.sep}nanoid${path.sep}index.js`)) {
      return { type: 'sourceFile', filePath: resolved.filePath.replace(/index\.js$/, 'index.browser.js') }
    }
    return resolved
  }
  return (defaultResolve ?? context.resolveRequest)(context, moduleName, platform)
}

module.exports = config
