<p align="center">
  <a href="https://gosplitter.com"><img src="docs/readme/banner-2.jpg" alt="Splitter: split bills, track spending" width="100%"></a>
</p>

<p align="center">
  <a href="https://gosplitter.com"><img src="docs/readme/btn-web.png" alt="Open the web app" height="44"></a>&nbsp;
  <a href="https://github.com/regalstreak/splitter/releases/latest/download/splitter.apk"><img src="docs/readme/btn-android.png" alt="Download for Android" height="44"></a>
  <br>
  <img src="docs/readme/btn-ios.png" alt="iPhone: TestFlight soon" height="44">&nbsp;
  <a href="#ai-assistants-mcp"><img src="docs/readme/btn-mcp.png" alt="Connect your AI assistant (MCP)" height="44"></a>
</p>

<p align="center">
  <a href="https://github.com/regalstreak/splitter/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/regalstreak/splitter?style=flat&color=8FB6FF&labelColor=1c1c20&label=release"></a>
  <a href="https://github.com/regalstreak/splitter/commits/main"><img alt="Commit activity" src="https://img.shields.io/github/commit-activity/m/regalstreak/splitter?style=flat&color=8FB6FF&labelColor=1c1c20"></a>
</p>

<h3 align="center">Bills with friends and your own spending, in one app.</h3>

<p align="center">
  Card and UPI alerts become transactions on their own. When a new spend comes in, one notification<br>
  lets you <b>Split with &lt;group&gt;</b> without opening the app. Works offline, syncs everywhere.
</p>

<p align="center">
  <img src="docs/readme/screens.jpg" alt="Splitter screens: your month, split from the notification, groups, settle up, budgets, bank alerts" width="100%">
</p>

<details>
<summary><b>More screens</b></summary>
<br>
<p align="center">
  <img src="docs/readme/txns.jpg" alt="Transactions" width="30%">
  <img src="docs/readme/expense.jpg" alt="Add expense" width="30%">
  <img src="docs/readme/groups.jpg" alt="Groups and people" width="30%">
</p>
</details>

## Get it

| | |
|---|---|
| **Web** | [gosplitter.com](https://gosplitter.com). Works on any phone or computer; add it to your home screen. |
| **Android** | [Download the APK](https://github.com/regalstreak/splitter/releases/latest/download/splitter.apk) from the [latest release](https://github.com/regalstreak/splitter/releases/latest). Or get automatic updates through [Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/regalstreak/splitter) (one tap adds it). Orion Store listing pending; Play Store coming. |
| **iPhone** | TestFlight coming soon. Until then, use the web app. |
| **AI assistants** | Connect Claude, ChatGPT, Cursor or any MCP client to your account: add `https://api.gosplitter.com/mcp` as a custom connector, sign in and approve. It can read your groups and spends and add expenses for you. [More](#ai-assistants-mcp) |

The APK on the latest release is rebuilt on every change, so a fresh download is always current. Installed apps update themselves over the air (EAS Update); a native change gets a new version and release, which the app offers under Me → App. Your version and a check-for-updates button are under **Me → App**.

## What's new

- **0.1.0** · Android and web builds on GitHub, over-the-air updates
- Invite links survive sign-up: new people land on *Join &lt;group&gt;* and are added after signing in
- Split-from-notification prompt that shows what the notification looks like before asking
- Forwarding setup checks itself off step by step, and can start over with a new address
- Android Chrome sync fixes (background tabs, sign-out, joining a group)

## Under the hood

Splitwise-style bill splitting + automatic spend tracking for India, offline-first.

- **iOS + Android + web**: Expo SDK 54 (React Native 0.81, New Architecture), dark UI (see Design)
- **Offline-first sync**: [LiveStore](https://livestore.dev) (event-sourced SQLite on device) syncing through **Cloudflare Durable Objects**
- **Server**: one Cloudflare Worker for sync, auth, Gmail ingestion, inbound email, push and cron
- **Free to run** on the Cloudflare Workers free plan at friends-and-family scale

## Features

| Splitting | Spend management | Automation |
|---|---|---|
| Groups (home / trip / couple / friends), placeholder members, invite links + claim-your-spot | Monthly spend = personal transactions **+ your share** of group expenses (no double counting) | Gmail connect (read-only, Pub/Sub push or 10-min polling) |
| Split equally / exact amounts / % / shares, deterministic paise rounding | Category donut, daily bars, top merchants, month-over-month | Forwarding address (any mail provider) via Cloudflare Email Routing |
| Balances, simplify debts, settle up via **UPI deep link** | Budgets per category with progress | Rule-based parsers for HDFC, Axis, ICICI, SBI/SBI Card, Kotak, IDFC, Niyo/SBM, Amex, OneCard… + optional Workers AI fallback |
| Activity feed, edit history, multi-currency trips | Category rules (“always categorise X as Y”), search, filters, swipe actions | Push notification with action buttons: **Split with &lt;learned group&gt;**, **Split…**, **Personal** |
| Works fully offline; syncs when back | One feed of every spend: bank, manual and your share of group bills (swipe right = split) | Merchant → group learning for the suggestion |

## Design

Started from a study of Spotify Wrapped's structure (one key colour, art at the edges, big type),
then moved away from its look:

- **One colour for the whole app: blue.** Meaning comes from the words ("to get back", "you owe"),
  not from a red/green pair. Themes: black (default), dark and light.
- **Ink belongs to the frame** (white on dark, near-black on light): tab bar, add button, toasts.
- **Colour lives in the art, at the edges**: "flow", a domain-warped noise field in four blues, pre-rendered
  into seamless 20 s video loops (`scripts/render-flow.py` → `assets/flow/`) and played muted with hardware
  decode, only while the screen is focused. Group covers are stills from the same field.
- **Mark**: a pie with one share pulled out (`assets/brand/*.svg`; icons are rendered from these).
- **Type**: Archivo Expanded Black for headlines and numbers, Archivo Expanded Light for section
  labels, Figtree for body text. These are static instances generated from the variable fonts and live in `assets/fonts/`.
- **Motion**: fade and rise once, 650 ms on `cubic-bezier(.3,.95,.85,1)`, 100 ms stagger. Hero numbers count up.
  No springs, no bounce (`ui/motion.ts`).
- No emoji in the UI. Sentence case. Short, second-person copy.

## Web app

Until the App Store build is live, the same app runs in the browser. It's served by the API Worker
itself (Workers static assets), so the browser talks to one origin: no CORS, and a strict
Content-Security-Policy with no third-party scripts.

```bash
pnpm dev:server          # API on :8791 (WEB_ORIGINS in .dev.vars lets the dev web app call it)
pnpm dev:web             # Expo web dev server on :8081
pnpm build:web           # production export → apps/mobile/dist (served by the Worker)
pnpm deploy              # builds the web app, then `wrangler deploy` (API + web together)
```

How it works:

- **Offline data**: LiveStore's web adapter keeps SQLite in the browser's private file system
  (OPFS), one directory per account and store, so sign-out can erase it. Metro can't bundle web
  workers, so `scripts/build-web-workers.mjs` builds the leader and shared workers plus the SQLite
  wasm into `public/livestore/` with esbuild; a small Babel plugin points the main thread's wasm
  loader there. Tabs share one database through the shared worker.
- **Platform files**: `lib/platform/*.web.ts` replace secure storage (localStorage + CSP),
  preferences, the LiveStore adapter and the local wipe; `lib/notifications.web.ts` is a no-op.
- **Routing**: browser page loads get the web app, everything else is API (`apps/server/src/web.ts`),
  so `/groups` is the page on refresh and JSON for the app's own requests.
- **Google sign-in**: the web app passes `client=web`; Google returns to `/oauth/done` on the same
  origin, which hands the one-time code to the tab holding the PKCE verifier.
- **Install**: a web manifest and iOS meta tags make "Add to Home Screen" open full screen with
  its own icon. On wide screens the layout stays a centred phone-width column.

Not on web (phone only): push notifications and split-from-notification, Sign in with Apple, the
Face ID lock, and opening UPI apps from a desktop browser.

Download size (brotli): app 1.2 MB, LiveStore workers 0.7 MB, SQLite wasm 0.25 MB, plus the
1.4–1.7 MB art video. Hashed files are cached immutably.

## AI assistants (MCP)

Anyone can connect their own assistant (Claude, ChatGPT, Cursor, any MCP client) to their own
account: add **`https://api.gosplitter.com/mcp`** (or `https://<your domain>/mcp` on your own deployment) as a custom
connector, sign in when it asks, and approve.
The address is shown in the app under You → AI assistants, which also lists connections with
Disconnect.

Tools: `get_overview`, `list_groups`, `get_group`, `list_group_expenses`, `list_transactions`,
`spending_summary` (read), and `add_expense`, `split_transaction`, `record_payment`,
`delete_expense`, `set_transaction_category`, `add_spend` (write; hidden if the user unticks
"Make changes for you" on the consent screen).

How it works:

- **OAuth 2.1** via `@cloudflare/workers-oauth-provider` (`apps/server/src/oauth.ts`): discovery,
  dynamic client registration and Client ID Metadata Documents, PKCE, refresh tokens, revocation;
  state in the `OAUTH_KV` namespace, tokens stored hashed. `/oauth/authorize` starts a consent
  bound to the browser by a `__Host-` cookie and sends it to the web app's `/connect` screen, where
  the user is signed in with their normal session; signed-out users sign in first and come back.
- **Data** (`apps/server/src/store-client.ts`): the `StoreClientDO` Durable Object runs a real
  LiveStore client per (user, store). It pulls the store, answers queries and commits events like
  a phone would, so changes reach every member's devices. It reaches the sync backend through
  `SyncBackendDO.rpcAs`, which verifies an HMAC naming the user and re-checks access on every call;
  group events are checked with the same rules as phone pushes (`authz.ts`) before they are
  committed. Plain DO-RPC sync is closed.
- **Server** (`apps/server/src/mcp.ts`): stateless Streamable HTTP at `/mcp`, a fresh MCP server per
  request, 600 tool calls per user per hour. Days and months are India time.
- Deleting an account revokes every connection and erases the server-side copies.

```bash
node --experimental-strip-types apps/server/test/mcp-e2e.ts   # against `pnpm dev:server`
```

## Performance

Long lists are virtualised (FlashList), with no paging buttons: Home, the group page and search recycle rows, so
memory stays flat at any length. The art is a video, so an idle screen draws 0 frames. In development,
You → Developer can flood a test account (5,000 transactions, a group with 1,500 expenses) and `[perf]` logs
in Metro flag any derivation slower than 8 ms.

Release build on an Android emulator (Pixel profile) with that data loaded, measured with `dumpsys gfxinfo`:

| Screen | Median frame | 99th pct | Janky frames | Slow UI-thread frames |
| --- | --- | --- | --- | --- |
| Home, idle | 0 frames drawn | | | |
| Home, 20 flings through months of history | 17 ms | 21 ms | 2.7% | 0 |
| Search list (5,000 rows), 20 flings | 17 ms | 18 ms | 2.7% | 0 |
| Group with 1,500 expenses, 25 flings | 21 ms | 26 ms | 0.24% | 0 |

## Architecture

```
┌──────────── Phone (Expo) ────────────┐        ┌──────────────── Cloudflare Worker ────────────────┐
│ LiveStore (expo-sqlite)              │  WS    │ /?storeId=…  → session + membership (D1)          │
│  ├ user-<id>   txns, budgets, rules  │◀──────▶│              → SyncBackendDO (event log, per store)│
│  └ group-<id>  members, expenses,    │        │                 onPush: validates expense totals,  │
│                settlements, activity │        │                 member claims, creator             │
│ every read = local SQL, instant      │  HTTPS │ Hono API: sign-in / sessions / invites / inbox    │
│ writes queue offline                 │◀──────▶│ Gmail: OAuth, history sync, Pub/Sub webhook, cron │
│ push actions → one-tap split         │        │ email(): forwarded alerts → same parser pipeline  │
└──────────────────────────────────────┘        │ ingest: parse → dedupe → D1 inbox → Expo push     │
                                                └────────────────────────────────────────────────────┘
```

- **Event sourcing as a ledger**: every change is an event (`v1.ExpenseAdded`, `v1.SettlementRecorded`, …).
  Balances are computed on device from materialised tables (`packages/schema/src/ledger.ts`).
- **Group creation works offline**: the first member to sync a new random group id registers it.
- **Mail transactions** are parsed server-side into a D1 `inbox`; the app pulls them into the user
  store (`v1.TxnImported`, idempotent by id) and the push notification carries the full transaction,
  so the one-tap split works even before the inbox sync completes.

## Repo

```
packages/core     money (paise), split math, balances + debt simplification, categoriser, UPI links,
                  bank-alert email parsers (tested on real HDFC/Axis/Niyo alerts), split suggestions
packages/schema   LiveStore schemas: user store + group store (events, tables, materializers), ledger helpers
apps/server       Cloudflare Worker (wrangler.jsonc, D1 migrations, sync DO, Gmail, email, cron, push)
apps/mobile       Expo app (expo-router, Reanimated, gesture-handler, SVG charts, notifications)
patches/          pnpm patch for @livestore/adapter-expo 0.5.1 (first-boot import bug)
```

## Run it locally

Prereqs: Node 24, pnpm 10, Xcode (iOS) and/or Android SDK, CocoaPods.

```sh
pnpm install

# server (http://localhost:8791) — D1 + Durable Objects run locally in workerd
cp apps/server/.dev.vars.example apps/server/.dev.vars   # then fill AUTH_SECRET / TOKEN_ENC_KEY
pnpm --filter @splitter/server db:migrate:local
pnpm dev:server

# app
cd apps/mobile
npx expo run:ios            # or: npx expo run:android  (then: adb reverse tcp:8791 tcp:8791)
```

The app talks to `http://localhost:8791` on the iOS simulator and `10.0.2.2:8791` on the Android
emulator. For a phone on Wi‑Fi set `EXPO_PUBLIC_API_URL=http://<your-mac-ip>:8791`.

**Try the full loop without Gmail**: *You → Developer → “Swiggy · HDFC card”* sends a realistic bank
alert through the server parser → inbox → your Spend feed (and a push when push is configured).

## Security model

**Sign-in.** Only verified identities can sign in: **Sign in with Apple** (identity token checked
against Apple's keys, audience and nonce), **Google** (browser OAuth; the app gets a one-time code
that only it can redeem, because PKCE binds the code to a secret that never leaves the phone), or an
**emailed 6-digit code** (stored as an HMAC, 10-minute expiry, 5 attempts, 30 s resend cooldown,
rate limited per address and IP). The same verified email signs into the same account whichever
method is used. Name-only accounts exist only on a local dev server (`DEV_MODE` in `.dev.vars`).

**Sessions.** Random 256-bit bearer tokens, stored on the server only as SHA-256 hashes. Sliding
60-day expiry, 1-year maximum. Every device is listed under *You → Account* and can be signed out on its
own; *Sign out everywhere* revokes all of them. Tokens are only accepted in the `Authorization`
header, never in URLs. Signing out also erases that account's offline databases from the phone.

**Who can see what.** Personal data (transactions, budgets, profile) lives in a per-user store that
only that user's sessions can open. Group data is readable only by group members. Membership is
checked on connect, on every push and pull, and live connections are closed when someone leaves,
is removed or deletes their account.

**Who can change what.** The phone is not trusted. Every group event is authorised on the server
(`apps/server/src/authz.ts`). You can only act as your own member. You can only claim an unclaimed
placeholder, and only for yourself. You can only edit yourself, or placeholders you added, so nobody
can swap a friend's UPI ID for their own. Only the group creator can remove members. Expenses can
be changed by their creator, the people in them, or the group creator. Payments must involve the
person recording them. Amounts must add up. Unknown events are rejected.

**Invites.** 10-character codes (≈50 bits) that expire after 14 days, can be reset by the group
creator, and are rate limited (20 attempts an hour per user).

**Mail.** Forwarded bank alerts are only accepted if Cloudflare authenticated the sender
(DMARC, or DKIM aligned with the From domain) and the sender is a known bank domain. Unknown
forwarding addresses are dropped silently, so they can't be probed. Gmail Pub/Sub pushes must carry a
Google-signed OIDC token for the configured service account. Gmail access is revoked at Google on
disconnect and on account deletion, and refresh tokens are AES-GCM encrypted at rest. Notification
payloads are only hints: the app re-reads the transaction from the server before acting on it.

**Account deletion** (*You → Delete account*) revokes Gmail and erases the profile, identities,
sessions, push tokens, inbox and mail connection, plus the user's private sync store. Expenses
shared in groups stay with the other members.

**Transport.** Release builds refuse non-https servers and disallow cleartext HTTP.

## Tests

```sh
pnpm -r test                     # core (money, splits, parsers), schema, server (authz, auth, crypto, mail auth)
pnpm dev:server                  # then, against the running local server:
node --experimental-strip-types apps/server/test/auth-e2e.ts   # sign-in, brute force, sessions, deletion, input limits
node --experimental-strip-types apps/server/test/sync-e2e.ts   # offline sync, convergence, access control, tampered clients
```

## Production setup

### 1. Cloudflare

```sh
cd apps/server
npx wrangler login
npx wrangler d1 create splitter                 # put the id into wrangler.jsonc → database_id
npx wrangler d1 migrations apply splitter --remote
npx wrangler secret put AUTH_SECRET             # openssl rand -hex 32
npx wrangler secret put TOKEN_ENC_KEY           # openssl rand -base64 32
npx wrangler secret put RESEND_API_KEY          # for emailed sign-in codes
npx wrangler deploy
```

In `wrangler.jsonc` vars set `PUBLIC_URL` (must be https: the Worker refuses to serve otherwise),
`EMAIL_FROM` (a sender on a domain verified in Resend) and `APPLE_AUDIENCES` (iOS bundle id).
Never set `DEV_MODE` in production; it belongs only in the git-ignored `.dev.vars`.

### 2. Google sign-in + Gmail (optional; email codes and forwarding work without it)

1. Google Cloud project → enable the **Gmail API** → OAuth consent screen (External), published as
   **In production**.
2. Create an OAuth client of type **Web application** with redirect URI `${PUBLIC_URL}/auth/google/callback`.
   Put the client id in `GOOGLE_CLIENT_ID` (vars) and run `wrangler secret put GOOGLE_CLIENT_SECRET`.
3. Real-time Gmail (otherwise the cron polls every 10 min): create a Pub/Sub topic and grant
   `gmail-api-push@system.gserviceaccount.com` *Pub/Sub Publisher*. Create a push subscription to
   `${PUBLIC_URL}/gmail/push` with **authentication enabled** (a service account of your own, audience =
   that URL). Set `GMAIL_PUBSUB_TOPIC`, `PUBSUB_AUDIENCE` and `PUBSUB_SERVICE_ACCOUNT`.

`gmail.readonly` is a restricted scope: more than 100 users needs Google verification plus a yearly CASA audit.

### 3. Sign in with Apple

Enable the *Sign in with Apple* capability for the bundle id in the Apple Developer portal. The
app already declares it. App Store rules require it when Google sign-in is offered.

### 4. Forwarding address (any provider)

Cloudflare dashboard → your domain → **Email Routing** → catch-all → *Send to Worker* `splitter-server`.
Set `INBOUND_EMAIL_DOMAIN`. Users forward bank alerts to `t_<token>@<domain>` (shown in the app); the
Gmail forwarding confirmation code is captured and displayed in the app.

### 5. Push notifications + builds

```sh
cd apps/mobile
npx eas-cli init        # writes extra.eas.projectId → enables Expo push tokens
npx eas-cli build -p ios --profile production --auto-submit   # → TestFlight
npx eas-cli build -p android --profile production             # → .aab for Google Play
npx eas-cli build -p android --profile apk                    # → installable APK (GitHub release)
```

CI (`.github/workflows/release.yml`) does all of this on every push; see [PRODUCTION.md](PRODUCTION.md)
for the store release process.

### 6. Optional: Workers AI fallback

Uncomment `"ai": { "binding": "AI" }` in `wrangler.jsonc` to parse unknown alert formats with
Llama 3.3 (free tier: 10k neurons/day). Known banks never hit the LLM.

## Notes & limits

- Expo **SDK 54** is pinned because LiveStore's Expo adapter (0.5.1) targets `expo-sqlite@16`.
  `patches/@livestore__adapter-expo@0.5.1.patch` fixes a first-boot crash in that adapter.
- Concurrent edits of the *same* expense: last write wins (shown in activity). Adds never conflict.
- Notification action buttons open the app to finish the split (reliable on both platforms).
- Some banks only send UPI alerts by SMS; ask users to enable email alerts in netbanking.
