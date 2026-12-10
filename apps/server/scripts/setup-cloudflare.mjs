#!/usr/bin/env node
/**
 * One-command production setup on Cloudflare (safe to re-run):
 *
 *   npx wrangler login                       # once
 *   node apps/server/scripts/setup-cloudflare.mjs [--domain splitter.app]
 *
 * 1. creates the D1 database and the OAUTH_KV namespace (or reuses them) and writes their ids
 *    into wrangler.jsonc
 * 2. generates AUTH_SECRET and TOKEN_ENC_KEY if they aren't set yet (never rotates them: that would
 *    sign everyone out and lose Gmail connections)
 * 3. pushes any other secrets found in the environment (RESEND_API_KEY, GOOGLE_CLIENT_SECRET,
 *    EXPO_ACCESS_TOKEN, REVIEW_LOGIN)
 * 4. applies D1 migrations, builds the web app and deploys
 * 5. sets PUBLIC_URL to the custom domain, or to the workers.dev URL from the first deploy
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG = join(root, 'wrangler.jsonc')
const args = process.argv.slice(2)
const domain = args.includes('--domain') ? args[args.indexOf('--domain') + 1] : null

const wrangler = (cmdArgs, opts = {}) =>
  execFileSync('npx', ['wrangler', ...cmdArgs], { cwd: root, encoding: 'utf8', stdio: opts.input !== undefined ? ['pipe', 'pipe', 'pipe'] : ['inherit', 'pipe', 'pipe'], input: opts.input })
const step = (s) => console.log(`\n▸ ${s}`)
const config = () => readFileSync(CONFIG, 'utf8')
const patch = (re, value) => writeFileSync(CONFIG, config().replace(re, value))

step('Cloudflare account')
console.log(wrangler(['whoami']).split('\n').filter((l) => /logged in|Account Name|│/.test(l)).slice(0, 6).join('\n'))

step('D1 database "splitter"')
const d1 = JSON.parse(wrangler(['d1', 'list', '--json']))
let db = d1.find((d) => d.name === 'splitter')
if (!db) {
  wrangler(['d1', 'create', 'splitter'])
  db = JSON.parse(wrangler(['d1', 'list', '--json'])).find((d) => d.name === 'splitter')
}
patch(/"database_id": "[^"]*"/, `"database_id": "${db.uuid}"`)
console.log('  id', db.uuid)

step('KV namespace OAUTH_KV')
const kvs = JSON.parse(wrangler(['kv', 'namespace', 'list']))
let kv = kvs.find((k) => k.title === 'splitter-oauth' || k.title.endsWith('OAUTH_KV'))
if (!kv) {
  wrangler(['kv', 'namespace', 'create', 'splitter-oauth'])
  kv = JSON.parse(wrangler(['kv', 'namespace', 'list'])).find((k) => k.title === 'splitter-oauth')
}
patch(/("binding": "OAUTH_KV",[\s\S]*?"id": )"[^"]*"/, `$1"${kv.id}"`)
console.log('  id', kv.id)

step('Secrets')
let existing = []
try {
  existing = JSON.parse(wrangler(['secret', 'list', '--format', 'json'])).map((s) => s.name)
} catch {
  // the Worker doesn't exist until the first deploy; secret put creates it
}
const put = (name, value) => {
  wrangler(['secret', 'put', name], { input: value })
  console.log(`  set ${name}`)
}
if (!existing.includes('AUTH_SECRET')) put('AUTH_SECRET', randomBytes(32).toString('hex'))
if (!existing.includes('TOKEN_ENC_KEY')) put('TOKEN_ENC_KEY', randomBytes(32).toString('base64'))
for (const name of ['RESEND_API_KEY', 'GOOGLE_CLIENT_SECRET', 'EXPO_ACCESS_TOKEN', 'REVIEW_LOGIN']) if (process.env[name]) put(name, process.env[name])

if (domain) {
  patch(/"PUBLIC_URL": "[^"]*"/, `"PUBLIC_URL": "https://${domain}"`)
  // the zone must be on this Cloudflare account; deploy then creates the custom domain + certificate
  if (!config().includes('"custom_domain": true')) patch(/("main": "src\/index.ts",)/, `$1\n  "routes": [{ "pattern": "${domain}", "custom_domain": true }],`)
}

step('Migrations')
console.log(wrangler(['d1', 'migrations', 'apply', 'splitter', '--remote']).split('\n').slice(-6).join('\n'))

step('Build web app')
execFileSync('pnpm', ['--filter', '@splitter/mobile', 'build:web'], { cwd: root, stdio: 'inherit' })

step('Deploy')
const out = wrangler(['deploy'])
console.log(out.split('\n').slice(-8).join('\n'))
const workersDev = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/.exec(out)?.[0]
if (!domain && workersDev && !config().includes(`"PUBLIC_URL": "${workersDev}"`)) {
  step(`PUBLIC_URL → ${workersDev} (redeploying)`)
  patch(/"PUBLIC_URL": "[^"]*"/, `"PUBLIC_URL": "${workersDev}"`)
  console.log(wrangler(['deploy']).split('\n').slice(-3).join('\n'))
}
const url = domain ? `https://${domain}` : workersDev

// phone builds talk to the same server
const EAS = join(root, '../mobile/eas.json')
writeFileSync(EAS, readFileSync(EAS, 'utf8').replace(/"EXPO_PUBLIC_API_URL": "https:\/\/[^"]*"/g, `"EXPO_PUBLIC_API_URL": "${url}"`))
console.log(`\n✓ Live at ${url}\n  MCP: ${url}/mcp\n  Health: ${url}/ (JSON)\n`)

