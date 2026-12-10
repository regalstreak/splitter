// Bundles LiveStore's web workers + SQLite wasm into public/livestore/ for the Expo web build.
// Metro can't bundle web workers or `new URL(..., import.meta.url)` assets, so esbuild does it.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '../public/livestore')
mkdirSync(out, { recursive: true })
const require = createRequire(import.meta.url)

const common = {
  outdir: out,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: false,
  conditions: ['browser', 'import', 'default'],
  // wasm is loaded at runtime via new URL('…wasm', import.meta.url) → served next to the workers
  loader: { '.wasm': 'file' },
  define: { 'import.meta.env.SSR': 'undefined', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
}
await build({ ...common, entryPoints: { worker: join(here, '../web/worker.ts') } })
// the shared-worker entry runs on import, but its package marks itself side-effect free
await build({ ...common, entryPoints: { 'shared-worker': join(here, '../web/shared-worker.ts') }, ignoreAnnotations: true })

// wasm used by the main thread (rewritten to /livestore/ by babel) and by the workers
const waDir = join(dirname(require.resolve('@livestore/adapter-web')).split('/@livestore/')[0], '@livestore/wa-sqlite')
for (const f of ['wa-sqlite.wasm', 'wa-sqlite.mjs']) copyFileSync(join(waDir, 'dist', f), join(out, f))
console.log('web workers →', out)
