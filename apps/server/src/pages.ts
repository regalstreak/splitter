/**
 * Server-rendered pages: privacy policy, terms, account deletion (Google Play needs a web URL),
 * the invite landing page, and the files that let https links open the phone app
 * (apple-app-site-association, assetlinks.json). Plain HTML in the app's colours, no scripts
 * except the invite page's hand-off to the app.
 */
import type { Hono } from 'hono'

import type { Env } from './env.ts'

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

const UPDATED = '10 December 2026'

const shell = (title: string, body: string, opts: { script?: string } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Splitter</title><meta name="theme-color" content="#000000">
<style>
:root{color-scheme:dark}
body{margin:0;background:#000;color:#fff;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:680px;margin:0 auto;padding:56px 24px 96px}
h1{font-size:34px;line-height:1.15;margin:0 0 8px;color:#8FB6FF;letter-spacing:-.5px}
h2{font-size:19px;margin:36px 0 8px}
p,li{color:#C8C8C8}a{color:#8FB6FF}
.muted{color:#8A8A8A;font-size:14px}
.btn{display:inline-block;padding:14px 26px;border-radius:999px;background:#8FB6FF;color:#000;font-weight:700;text-decoration:none;margin:8px 8px 0 0}
.btn.alt{background:#1C1C1C;color:#fff}
code.big{display:block;font-size:30px;letter-spacing:6px;color:#8FB6FF;margin:12px 0 4px}
</style></head><body><main>${body}</main>${opts.script ? `<script>${opts.script}</script>` : ''}</body></html>`

const html = (body: string, extraCsp = '') =>
  new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; ${extraCsp}base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      'Cache-Control': 'public, max-age=300',
    },
  })

const who = (env: Env) => esc(env.LEGAL_ENTITY || 'the Splitter team')
const contact = (env: Env) => (env.SUPPORT_EMAIL ? `<a href="mailto:${esc(env.SUPPORT_EMAIL)}">${esc(env.SUPPORT_EMAIL)}</a>` : 'the support address in the app')

const privacy = (env: Env) =>
  shell(
    'Privacy policy',
    `<h1>Privacy policy</h1><p class="muted">Last updated ${UPDATED}</p>
<p>Splitter helps you split bills with friends and see where your money goes. It is run by ${who(env)}. This page says what we collect, why, and what you can do about it. We don't sell your data, show ads, or share it for advertising.</p>
<h2>What we collect</h2>
<ul>
<li><b>Account</b>: your name, email address, and if you use them, your Apple or Google account identifier. Optional: your UPI ID, so friends can pay you back.</li>
<li><b>Groups and expenses</b>: groups you create or join, their members, expenses, splits and payments. These are shared with the other members of each group; that is the point of a group.</li>
<li><b>Your transactions</b>: card, UPI and bank transactions you add, or that Splitter reads from bank alert emails (below), with categories, budgets and notes you set. Only you can see these.</li>
<li><b>Devices</b>: the devices you are signed in on (name and platform), and a push notification token for each, so we can notify you about new transactions and group activity.</li>
<li><b>AI assistants</b>: if you connect one (Claude, ChatGPT, …), which assistant it is and what you allowed it to do.</li>
</ul>
<h2>Bank alert emails</h2>
<p>If you connect Gmail, Splitter asks for read-only access and only reads emails from known bank and card alert senders. From each alert it keeps the transaction details (amount, merchant, account's last digits, time); it does not keep the email itself. If you forward alerts to your personal Splitter address instead, the same applies. When a bank uses a format Splitter doesn't recognise, the alert's text may be processed by an AI model running on Cloudflare to extract the transaction; it is not stored or used to train models.</p>
<p>Splitter's use of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. Gmail data is used only to show you your own transactions. It is never used for advertising, never sold, never read by people except when you ask us to help with a problem, and never used to train AI models.</p>
<h2>Where it's kept</h2>
<p>Data is stored and processed on Cloudflare's network. A copy of your own data is kept on your devices so the app works offline. Sign-in codes are sent by our email provider (Resend). Push notifications go through Apple, Google and Expo.</p>
<h2>How long</h2>
<p>As long as you have an account. Signed-out devices erase their offline copy. Server logs are kept for a few days for security and debugging.</p>
<h2>Your choices</h2>
<ul>
<li>Disconnect Gmail, AI assistants or other devices at any time in the app under You.</li>
<li>Delete your account in the app (You → Delete account), or see <a href="/delete-account">how to delete your account</a>. This deletes your profile, transactions, budgets and mail connection. Expenses you shared in groups stay visible to the other members, because they are part of their records too.</li>
<li>Ask us for a copy of your data or to correct it: ${contact(env)}.</li>
</ul>
<h2>Children</h2><p>Splitter is not meant for children under 13 and we don't knowingly collect their data.</p>
<h2>Changes</h2><p>If we change this policy in a way that matters, we'll tell you in the app before it applies.</p>
<p class="muted">Questions: ${contact(env)}</p>`,
  )

const terms = (env: Env) =>
  shell(
    'Terms',
    `<h1>Terms of use</h1><p class="muted">Last updated ${UPDATED}</p>
<p>These terms are between you and ${who(env)}. By using Splitter you agree to them.</p>
<h2>What Splitter is</h2>
<p>Splitter keeps track of shared expenses and your own spending. It does not hold, move or lend money. Payments you make through UPI apps happen in those apps, between you and the other person.</p>
<h2>Your account</h2>
<p>Keep your devices and email secure; anyone who can sign in as you can see your data and change your groups. You're responsible for what you add, including expenses that involve other people. Be fair to them.</p>
<h2>Accuracy</h2>
<p>Transactions read from bank alerts, categories and balances are worked out automatically and can be wrong. Check anything that matters against your bank. Splitter is not financial, tax or legal advice.</p>
<h2>AI assistants</h2>
<p>If you connect an AI assistant, it acts as you within what you allowed. You're responsible for the changes it makes; you can disconnect it at any time.</p>
<h2>Acceptable use</h2>
<p>Don't misuse the service: no attacking it, scraping other people's data, or using it for anything illegal. We may suspend accounts that do.</p>
<h2>The service</h2>
<p>We work to keep Splitter available and your data safe, but it is provided as is, without warranties, and to the extent the law allows we aren't liable for indirect losses. We may change or stop features; if we shut Splitter down we'll give you time to export your data.</p>
<h2>Ending</h2><p>You can delete your account at any time. These terms are governed by the laws of India.</p>
<p class="muted">Questions: ${contact(env)}</p>`,
  )

const deletion = (env: Env) =>
  shell(
    'Delete your account',
    `<h1>Delete your Splitter account</h1>
<p><b>In the app</b> (iPhone, Android or <a href="/">web</a>): open <b>You</b>, scroll to the bottom and tap <b>Delete account</b>, then confirm. It takes effect immediately.</p>
<p><b>Can't sign in?</b> Email ${contact(env)} from the address on your account and ask us to delete it. We'll do it within 30 days.</p>
<h2>What is deleted</h2>
<ul><li>Your profile, email address, UPI ID and sign-in methods</li><li>Your personal transactions, budgets, categories and notes</li><li>Your Gmail connection (access is revoked with Google) and forwarding address</li><li>Connected AI assistants, devices and push tokens</li></ul>
<h2>What stays</h2>
<p>Expenses and payments you shared in groups stay visible to the other members, shown under your name at the time, because they are part of their records. Backups are overwritten within 30 days.</p>`,
  )

const invite = (env: Env, code: string) => {
  const deep = `${env.APP_SCHEME}://join/${code}`
  return shell(
    'Join a group',
    `<h1>You're invited</h1><p>Someone wants to split expenses with you on Splitter.</p>
<p class="muted">Invite code</p><code class="big">${esc(code)}</code>
<p><a class="btn" href="${esc(deep)}">Open in the app</a><a class="btn alt" href="/invite/${esc(code)}">Continue on the web</a></p>
<p class="muted">No app yet? Use the web version. It works on any phone or computer.</p>`,
    // phones with the app installed jump straight in; everyone else stays on this page
    { script: `if(/Android|iPhone|iPad/i.test(navigator.userAgent))setTimeout(function(){location.href=${JSON.stringify(deep)}},300)` },
  )
}

// biome-ignore lint: any Variables
export const registerPages = <V extends object>(app: Hono<{ Bindings: Env; Variables: V }>) => {
  app.get('/privacy', (c) => html(privacy(c.env)))
  app.get('/terms', (c) => html(terms(c.env)))
  app.get('/delete-account', (c) => html(deletion(c.env)))
  app.get('/j/:code', (c) => {
    const code = (c.req.param('code') ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)
    // the hand-off script is inline and fixed: allow exactly it
    return html(invite(c.env, code), `script-src 'unsafe-inline'; `)
  })

  // https://<domain>/j/<code> opens the installed app (universal links / app links)
  app.get('/.well-known/apple-app-site-association', (c) => {
    if (!c.env.APPLE_TEAM_ID) return c.json({ error: 'Not configured' }, 404)
    return c.json({ applinks: { details: [{ appIDs: [`${c.env.APPLE_TEAM_ID}.me.neilagarwal.splitter`, `${c.env.APPLE_TEAM_ID}.com.regalstreak.splitter`], components: [{ '/': '/j/*' }] }] } })
  })
  app.get('/.well-known/assetlinks.json', (c) => {
    const prints = (c.env.ANDROID_CERT_SHA256 ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (!prints.length) return c.json({ error: 'Not configured' }, 404)
    return c.json([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: 'me.neilagarwal.splitter', sha256_cert_fingerprints: prints } }])
  })
}
