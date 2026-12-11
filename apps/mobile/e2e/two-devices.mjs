// Run: serve a web export (expo export -p web) on :8081, a local server on :8791, then
//   node apps/mobile/e2e/two-devices.mjs   (needs playwright)
// Two people, two browsers, one group, against the local server + the static web build.
import { chromium } from 'playwright'

const WEB = 'http://localhost:8081'
const API = 'http://127.0.0.1:8791'
let failures = 0
const ok = (c, m) => {
  console.log(`${c ? '  ✓' : '  ✗'} ${m}`)
  if (!c) failures++
}
const signup = async (name) => {
  const r = await fetch(`${API}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  const j = await r.json()
  return { token: j.token, userId: j.user.id, name }
}
const device = async (browser, user) => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await ctx.addInitScript((s) => localStorage.setItem('splitter.session.v1', JSON.stringify(s)), user)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log(`   [${user.name} page error]`, e.message))
  return { ctx, page }
}
const text = (page) => page.evaluate(() => document.body.innerText)
const waitText = async (page, re, ms = 20000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (re.test(await text(page))) return true
    await page.waitForTimeout(400)
  }
  return false
}
const tid = (id) => `[data-testid="${id}"]`

const addExpense = async (page, groupName, amount, description) => {
  await page.goto(`${WEB}/expense/new`)
  await page.waitForSelector(tid('amount-display'), { timeout: 15000 }).catch(async (e) => { console.log('   page:', (await text(page)).slice(0, 300).replace(/\n/g, ' / ')); throw e })
  const pick = page.locator(tid(`pick-group-${groupName}`))
  if (await pick.count()) await pick.click()
  for (const ch of String(amount)) await page.keyboard.press(ch)
  await page.click(tid('amount-next'))
  await page.fill(tid('description-input'), description)
  await page.click(tid('save-expense'))
  await page.waitForTimeout(600)
}

const main = async () => {
  const browser = await chromium.launch()
  const neil = await signup('Neil')
  const kunal = await signup('Kunal')
  const N = await device(browser, neil)
  const K = await device(browser, kunal)

  console.log('1. Neil creates a group in the app')
  await N.page.goto(`${WEB}/group/new`)
  await N.page.waitForSelector('input[placeholder="Koramangala flat"]')
  await N.page.fill('input[placeholder="Koramangala flat"]', 'Echoes test')
  await N.page.fill('input[placeholder="Name (and UPI ID)"]', 'Kunal')
  await N.page.getByRole('button', { name: 'Add member' }).click()
  await N.page.getByRole('button', { name: 'Create group' }).click()
  await N.page.waitForURL(/\/group\/[A-Za-z0-9_-]+$/, { timeout: 15000 })
  const groupId = N.page.url().split('/group/')[1]
  ok(groupId, `group page opened (${groupId})`)
  ok(await waitText(N.page, /Echoes test/), 'group name shown')

  console.log('2. Neil adds two expenses')
  await addExpense(N.page, 'Echoes test', 3262700, 'White petals resort')
  await addExpense(N.page, 'Echoes test', 229300, 'post home lunch')
  await N.page.goto(`${WEB}/group/${groupId}`)
  ok(await waitText(N.page, /White petals resort/) && (await waitText(N.page, /post home lunch/)), 'both expenses listed')
  ok(await waitText(N.page, /You’re owed/), 'Neil is owed money')

  console.log('3. Kunal joins with the invite and takes over "Kunal"')
  const inv = await (await fetch(`${API}/groups/${groupId}/invite`, { headers: { authorization: `Bearer ${neil.token}` } })).json()
  await K.page.goto(`${WEB}/j/${inv.code}`)
  ok(await waitText(K.page, /Kunal/), 'invite shows the placeholder to claim')
  console.log('   join page:', (await text(K.page)).replace(/\n+/g, ' / ').slice(0, 400))
  await K.page.getByText("I'm Kunal").first().click()
  await K.page.waitForTimeout(1500)
  await K.page.goto(`${WEB}/group/${groupId}`)
  ok(await waitText(K.page, /White petals resort/), 'Kunal sees Neil’s expenses')
  ok(await waitText(K.page, /You owe/), 'Kunal owes')

  console.log('4. Kunal adds an expense; Neil’s open screen updates by itself')
  await addExpense(K.page, 'Echoes test', 330000, 'gummies')
  await N.page.goto(`${WEB}/group/${groupId}`)
  ok(await waitText(N.page, /gummies/, 25000), 'Neil sees “gummies” without reloading')

  console.log('5. Same balances on both devices')
  await K.page.goto(`${WEB}/group/${groupId}`)
  await N.page.waitForTimeout(1500)
  const owed = (await text(N.page)).match(/You’re owed\s*\n?\s*₹([\d,]+(?:\.\d+)?)/)?.[1]
  const owe = (await text(K.page)).match(/You owe\s*\n?\s*₹([\d,]+(?:\.\d+)?)/)?.[1]
  ok(owed && owed === owe, `Neil owed ₹${owed} = Kunal owes ₹${owe}`)

  console.log('6. Offline change is kept and sent when back online')
  await N.page.goto(`${WEB}/expense/new`)
  await N.page.waitForSelector(tid('amount-display'))
  await N.ctx.setOffline(true)
  const pick = N.page.locator(tid('pick-group-Echoes test'))
  if (await pick.count()) await pick.click()
  for (const ch of '110000') await N.page.keyboard.press(ch)
  await N.page.click(tid('amount-next'))
  await N.page.fill(tid('description-input'), 'zin offline')
  await N.page.click(tid('save-expense'))
  await N.page.waitForTimeout(1500)
  const pendingOffline = await N.page.evaluate((uid) => JSON.parse(localStorage.getItem(`splitter.pending.v2.${uid}`) || '[]').length, neil.userId)
  ok(pendingOffline >= 1, `saved on the device while offline (${pendingOffline} pending)`)
  await K.page.goto(`${WEB}/group/${groupId}`)
  await K.page.waitForTimeout(3000)
  ok(!/zin offline/.test(await text(K.page)), 'Kunal doesn’t have it yet')
  await N.ctx.setOffline(false)
  ok(await waitText(K.page, /zin offline/, 30000), 'it reaches Kunal once Neil is back online')
  await N.page.goto(`${WEB}/group/${groupId}`)
  ok(await waitText(N.page, /zin offline/), 'and stays on Neil’s screen')

  await N.page.screenshot({ path: '/tmp/pw/neil-group.png' })
  await K.page.screenshot({ path: '/tmp/pw/kunal-group.png' })
  await browser.close()
  console.log(failures ? `\n${failures} FAILED ❌` : '\nALL UI CHECKS PASSED ✅')
  process.exit(failures ? 1 : 0)
}
main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
