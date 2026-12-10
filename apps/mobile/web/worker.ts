/**
 * LiveStore leader worker for the web build (one per store schema). Bundled by esbuild
 * (scripts/build-web-workers.mjs) into public/livestore/, outside Metro, which can't bundle workers.
 * The sync URL comes from the worker's own query string so one bundle works in every environment.
 */
import { makeWorker } from '@livestore/adapter-web/worker'
import { makeWsSync } from '@livestore/sync-cf/client'
import { groupSchema, SyncPayload, userSchema } from '@splitter/schema'

const params = new URL(self.location.href).searchParams
const sync = params.get('sync')
if (!sync) throw new Error('worker started without ?sync=')

makeWorker({
  schema: params.get('schema') === 'group' ? groupSchema : userSchema,
  sync: { backend: makeWsSync({ url: sync }) },
  syncPayloadSchema: SyncPayload,
  logLevel: 'Warn',
})
