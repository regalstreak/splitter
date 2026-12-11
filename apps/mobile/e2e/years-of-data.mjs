// Years of data in the real app (web build): 8 years of bank transactions plus a flat with years of
// expenses. Measures launch, first download, a later launch, lists, edits, and whether anything
// blocks the UI thread while syncing.
// Run: serve a web export (expo export -p web) on :8081, a local server on :8791, then
//   node apps/mobile/e2e/years-of-data.mjs   (needs playwright)
import { chromium } from 'playwright'

const WEB = 'http://localhost:8081'
const API = 'http://127.0.0.1:8791'
const TXNS = Number(process.env.TXNS ?? 25000)
const EXPENSES = Number(process.env.EXPENSES ?? 4000)
const YEAR = 365 * 864e5

let failures = 0
const ok = (c, m) => {
  console.log(`${c ? '  ✓' : '  ✗'} ${m}`)
  if (!c) failures++
}
const post = async (token, path, body) => {
  const r = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'cf-connecting-ip': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body) })
  return r.json()
}
const id = (n, p) => `${p}${String(n).padStart(19, '0')}`
const merchants = ['Swiggy', 'Zomato', 'Uber', 'Amazon', 'BigBasket', 'Ola', 'IRCTC', 'Netflix', 'Zepto', 'Blinkit', 'Starbucks', 'Myntra']

const seed = async () => {
  const s = await (await fetch(`${API}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Neil' }) })).json()
  const me = { token: s.token, userId: s.user.id, name: 'Neil' }
  const us = `u:${me.userId}`
  await post(me.token, '/v2/commands', { scope: us, commands: [{ id: id(1, 'p'), name: 'v1.ProfileSet', args: { userId: me.userId, name: 'Neil', upiVpa: null, email: null, currency: 'INR', at: Date.now() } }] })
  const now = Date.now()
  for (let b = 0; b < TXNS; b += 500) {
    const commands = Array.from({ length: Math.min(500, TXNS - b) }, (_, i) => {
      const n = b + i
      const m = merchants[n % merchants.length]
      return {
        id: id(n, 'c'),
        name: 'v1.TxnImported',
        args: { id: `mail_${String(n).padStart(24, '0')}`, source: 'forward', amount: 5000 + ((n * 7919) % 400000), currency: 'INR', direction: n % 17 ? 'debit' : 'credit', merchant: m, merchantKey: m.toUpperCase(), vpa: null, isP2P: false, category: n % 3 ? 'food' : 'shopping', accountLabel: 'HDFC ••1234', channel: 'upi', occurredAt: now - (n / TXNS) * 8 * YEAR - 3600e3, note: null, at: now },
      }
    })
    const r = await post(me.token, '/v2/commands', { scope: us, commands })
    if (!r.results) throw new Error(JSON.stringify(r))
  }
  // a flat with years of expenses
  const groupId = 'flat' + Math.random().toString(36).slice(2, 14)
  const gs = `g:${groupId}`
  const A = 'mNeil0000'
  const others = ['mRahul000', 'mPriya000', 'mAman0000']
  await post(me.token, '/v2/commands', {
    scope: gs,
    commands: [
      { id: id(1, 'g'), name: 'v1.GroupCreated', args: { groupId, name: 'Koramangala flat', emoji: '', kind: 'home', currency: 'INR', creator: { memberId: A, name: 'Neil', userId: me.userId, upiVpa: null }, at: now - 8 * YEAR } },
      ...others.map((m, i) => ({ id: id(2 + i, 'g'), name: 'v1.MemberAdded', args: { memberId: m, name: ['Rahul', 'Priya', 'Aman'][i], userId: null, upiVpa: null, actor: A, at: now - 8 * YEAR } })),
    ],
  })
  // register the group server-side (the app does this when it creates one)
  await fetch(`${API}/groups/${groupId}/invite`, { headers: { authorization: `Bearer ${me.token}` } })
  await post(me.token, '/v2/commands', { scope: us, commands: [{ id: id(9, 'j'), name: 'v1.GroupJoined', args: { id: groupId, name: 'Koramangala flat', emoji: '', kind: 'home', myMemberId: A, at: now - 8 * YEAR } }] })
  const all = [A, ...others]
  let owedToMe = 0
  for (let b = 0; b < EXPENSES; b += 300) {
    const commands = Array.from({ length: Math.min(300, EXPENSES - b) }, (_, i) => {
      const n = b + i
      const amount = 20000 + ((n * 104729) % 900000)
      const sharers = all.filter((_, k) => (n + k) % 5 !== 0)
      const each = Math.floor(amount / sharers.length)
      owedToMe += amount - (sharers[0] === A ? amount - each * (sharers.length - 1) : 0)
      return {
        id: id(n, 'e'),
        name: 'v1.ExpenseAdded',
        args: {
          id: `exp${String(n).padStart(8, '0')}`,
          description: ['Groceries', 'Electricity', 'Internet', 'Dinner', 'Rent share', 'Cylinder', 'Maid'][n % 7],
          amount,
          currency: 'INR',
          category: 'groceries',
          spentAt: now - (n / EXPENSES) * 8 * YEAR - 7200e3,
          splitType: 'equal',
          note: null,
          merchantKey: null,
          sourceTxnId: null,
          actor: A,
          at: now,
          payers: [{ memberId: A, amount }],
          shares: sharers.map((m, k) => ({ memberId: m, amount: k === 0 ? amount - each * (sharers.length - 1) : each, weight: null })),
        },
      }
    })
    const r = await post(me.token, '/v2/commands', { scope: gs, commands })
    if (!r.results?.every((x) => x.ok)) throw new Error(JSON.stringify(r).slice(0, 300))
  }
  return { me, groupId, owedToMe }
}

const main = async () => {
  const t0 = Date.now()
  const { me, groupId, owedToMe } = await seed()
  console.log(`seeded ${TXNS} transactions + ${EXPENSES} group expenses in ${((Date.now() - t0) / 1000).toFixed(1)} s`)

  const browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] })
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await ctx.addInitScript((s) => {
    if (location.origin !== 'http://localhost:8081') return
    localStorage.setItem('splitter.session.v1', JSON.stringify(s))
    // record anything that blocks the UI thread: a 10 ms timer that fires late was blocked
    window.__long = []
    let last = performance.now()
    setInterval(() => {
      const now = performance.now()
      const late = now - last - 10
      if (late > 50) window.__long.push(Math.round(late))
      last = now
    }, 10)
  }, me)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('   [page error]', e.message))
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/expo-notifications/.test(m.text()) && console.log(`   [${m.type()}]`, m.text().slice(0, 400)))
  if (process.env.TRACE) {
    page.on('request', (r) => r.url().includes('/v2/') && console.log('   req', new URL(r.url()).pathname, (r.postData() || '').slice(0, 160)))
    page.on('response', async (r) => {
      if (r.url().includes('/v2/sync')) {
        const j = await r.json().catch(() => null)
        console.log('   resp', JSON.stringify(Object.fromEntries(Object.entries(j?.scopes ?? {}).map(([k, v]) => [k, { v: v.version, n: v.rows?.length, more: v.more, denied: v.denied }]))))
      }
    })
  }
  const text = () => page.evaluate(() => document.body.innerText)
  const waitFor = async (re, ms = 120000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (re.test(await text())) return true
      await page.waitForTimeout(100)
    }
    return false
  }
  const longTasks = () => page.evaluate(() => window.__long.splice(0))
  const busy = (ms) => page.evaluate((ms) => { const e = performance.now() + ms; while (performance.now() < e); }, ms)

  console.log('1. First launch on a new device: downloads 8 years')
  let s = Date.now()
  await page.goto(`${WEB}/`)
  // the stall detector works: a deliberate 300 ms block is seen
  await busy(300)
  await page.waitForTimeout(100)
  ok((await longTasks()).some((d) => d >= 290), 'stall detector sees a deliberate 300 ms block')
  ok(await waitFor(/Spent in/), `Home is up in ${Date.now() - s} ms`)
  const done = await page.waitForFunction(() => !/Downloading/.test(document.body.innerText), null, { timeout: 120000 }).then(() => true)
  // wait until the whole history is on the device
  const countRows = () =>
    page.evaluate(
      (uid) =>
        new Promise((res) => {
          const r = indexedDB.open(`splitter-data-${uid}`)
          r.onsuccess = () => {
            const c = r.result.transaction('rows').objectStore('rows').count()
            c.onsuccess = () => res(c.result)
          }
        }),
      me.userId,
    )
  let rows = 0
  const dl = Date.now()
  for (let i = 0; i < 600; i++) {
    rows = await countRows()
    if (rows >= TXNS + EXPENSES * 2 + 8) break
    await page.waitForTimeout(250)
  }
  ok(done && rows >= TXNS + EXPENSES * 2 + 8, `all ${rows} rows stored on the device (${((Date.now() - s) / 1000).toFixed(1)} s from launch)`)
  let lt = await longTasks()
  const worst = Math.max(0, ...lt)
  ok(worst < 400, `UI thread during the download: worst block ${worst} ms (${lt.length} blocks over 50 ms)`)

  console.log('2. Numbers are right')
  await page.goto(`${WEB}/group/${groupId}`)
  const shows = await waitFor(/You’re owed/, 15000)
  if (!shows) console.log('   group page:', (await text()).replace(/\n+/g, ' / ').slice(0, 600))
  ok(shows, 'flat balance shows')
  // the hero number counts up: read it once it has settled
  let shown = null
  for (let i = 0; i < 40; i++) {
    const v = (await text()).match(/You’re owed\s*\n?\s*₹([\d,]+(?:\.\d+)?)/)?.[1]
    if (v && v === shown) break
    shown = v
    await page.waitForTimeout(400)
  }
  const expected = (owedToMe / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  ok(shown === expected, `owed ₹${shown}, same as adding up all ${EXPENSES} expenses (₹${expected})`)

  console.log('3. A later launch (history already on the device)')
  await page.goto('about:blank')
  await longTasks().catch(() => {})
  s = Date.now()
  await page.goto(`${WEB}/`)
  ok(await waitFor(/Spent in/, 30000), `Home in ${Date.now() - s} ms`)
  await page.waitForTimeout(2500)
  lt = await longTasks()
  ok(Math.max(0, ...lt) < 300, `no UI stalls after launch (worst ${Math.max(0, ...lt)} ms)`)
  const heap = await page.evaluate(() => (globalThis.gc?.(), performance.memory?.usedJSHeapSize ?? 0))
  ok(heap === 0 || heap < 80e6, `JS memory ${(heap / 1e6).toFixed(0)} MB (history is not held in memory)`)

  console.log('4. Lists read a page at a time')
  s = Date.now()
  await page.goto(`${WEB}/transactions`)
  ok(await waitFor(/Swiggy|Zomato|Uber/), `Transactions first page in ${Date.now() - s} ms`)
  // day headers seen while scrolling: the first page covers about a week
  const days = new Set()
  const grab = async () => {
    for (const m of (await text()).matchAll(/^(Today|Yesterday|Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,2} [A-Z][a-z]{2}(?: \d{4})?)$/gm)) days.add(m[1])
  }
  await grab()
  const firstPageDays = days.size
  await page.mouse.move(700, 600)
  for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 3000)
    await page.waitForTimeout(150)
    await grab()
  }
  ok(days.size > firstPageDays + 5, `scrolling reads further back (${firstPageDays} → ${days.size} days seen)`)
  await longTasks()
  s = Date.now()
  await page.fill('[data-testid="txn-search"]', 'irctc')
  ok(await waitFor(/IRCTC/), `search across 8 years: ${Date.now() - s} ms`)
  // a search with no match reads everything; it must still not freeze the screen
  s = Date.now()
  await page.fill('[data-testid="txn-search"]', 'nothing-matches-this')
  ok(await waitFor(/Nothing here/, 60000), `a search with no match (scans all 25,000): ${Date.now() - s} ms`)
  lt = await longTasks()
  ok(Math.max(0, ...lt) < 300, `searching doesn't freeze the screen (worst ${Math.max(0, ...lt)} ms)`)

  console.log('5. Edits stay instant with all that history')
  await page.goto(`${WEB}/group/${groupId}`)
  await waitFor(/You’re owed/)
  await longTasks()
  s = Date.now()
  await page.goto(`${WEB}/expense/new?groupId=${groupId}`)
  await page.waitForSelector('[data-testid="amount-display"]')
  for (const ch of '1200') await page.keyboard.press(ch)
  await page.click('[data-testid="amount-next"]')
  await page.fill('[data-testid="description-input"]', 'Plumber')
  const tap = Date.now()
  await page.click('[data-testid="save-expense"]')
  await page.goto(`${WEB}/group/${groupId}`)
  ok(await waitFor(/Plumber/, 10000), `new expense on screen ${Date.now() - tap} ms after saving`)
  await page.waitForTimeout(2000)
  lt = await longTasks()
  ok(Math.max(0, ...lt) < 300, `no UI stalls while it syncs (worst ${Math.max(0, ...lt)} ms)`)

  await page.screenshot({ path: '/tmp/pw/years-home.png' })
  await browser.close()
  console.log(failures ? `\n${failures} FAILED ❌` : '\nYEARS-OF-DATA CHECKS PASSED ✅')
  process.exit(failures ? 1 : 0)
}
main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
