/**
 * Web only: SQLite's wasm loader (@livestore/wa-sqlite) finds its .wasm via
 * `new URL('wa-sqlite.wasm', import.meta.url)`, which Metro can't resolve. Point it at the copy
 * that scripts/build-web-workers.mjs places in public/livestore/.
 */
const waSqliteImportMetaUrl = ({ types: t }) => ({
  name: 'wa-sqlite-import-meta-url',
  visitor: {
    MemberExpression(path, state) {
      const file = state.file.opts.filename ?? ''
      if (!file.includes(`${require('node:path').sep}@livestore${require('node:path').sep}wa-sqlite${require('node:path').sep}`)) return
      const { node } = path
      if (!t.isMetaProperty(node.object) || node.object.meta.name !== 'import' || !t.isIdentifier(node.property, { name: 'url' })) return
      path.replaceWith(t.binaryExpression('+', t.memberExpression(t.memberExpression(t.identifier('globalThis'), t.identifier('location')), t.identifier('origin')), t.stringLiteral('/livestore/wa-sqlite.mjs')))
    },
  },
})

module.exports = (api) => {
  const web = api.caller((c) => c?.platform === 'web')
  return {
    // LiveStore uses import.meta.env → needs these two
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
    plugins: [...(web ? [waSqliteImportMetaUrl] : []), 'babel-plugin-transform-vite-meta-env', '@babel/plugin-syntax-import-attributes'],
  }
}
