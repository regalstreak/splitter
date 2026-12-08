# Splitter

Splitwise-style bill splitting + automatic spend tracking for India, offline-first.
Bank/card alert emails become transactions; new spends arrive as a push notification with a
one-tap **“Split with &lt;group&gt;”** action.

- **iOS + Android** — Expo SDK 54 (React Native 0.81, New Architecture), dark UI (see Design)
- **Offline-first sync** — [LiveStore](https://livestore.dev) (event-sourced SQLite on device) syncing through **Cloudflare Durable Objects**
- **Server** — one Cloudflare Worker: sync backend, auth, Gmail ingestion, inbound email, push, cron
- **Free to run** on the Cloudflare Workers free plan at friends-and-family scale

## Features

| Splitting | Spend management | Automation |
|---|---|---|
| Groups (home / trip / couple / friends), placeholder members, invite links + claim-your-spot | Monthly spend = personal transactions **+ your share** of group expenses (no double counting) | Gmail connect (read-only, Pub/Sub push or 10-min polling) |
| Split equally / exact amounts / % / shares, deterministic paise rounding | Category donut, daily bars, top merchants, month-over-month | Forwarding address (any mail provider) via Cloudflare Email Routing |
| Balances, simplify debts, settle up via **UPI deep link** | Budgets per category with progress | Rule-based parsers for HDFC, Axis, ICICI, SBI/SBI Card, Kotak, IDFC, Niyo/SBM, Amex, OneCard… + optional Workers AI fallback |
| Activity feed, edit history, multi-currency trips | Category rules (“always categorise X as Y”), search, filters, swipe actions | Push notification with action buttons: **Split with &lt;learned group&gt;**, **Split…**, **Personal** |
| Works fully offline; syncs when back | Review inbox (swipe right = split, left = personal) | Merchant → group learning for the suggestion |

## Design

Adapted from a frame-by-frame study of Spotify Wrapped
([spotify-wrapped-design-language](https://github.com/Dhaiwat10/spotify-wrapped-design-language)), not copied:

- **One dark ground** (`#1C1C1C`, or black). Dark-only by design.
- **One accent colour per screen**: lime (Home, adding, review), lilac (Groups, You), coral (Spend). A group
  page takes lime when you're owed, coral when you owe, lilac when settled. Meaning comes from the
  words ("you owe", "owes you"), not from a red/green pair.
- **White belongs to the frame**: tab bar, add button, toasts and list rows.
- **Colour lives in the art, at the edges**: rings drawn as radial gradients through an
  eight-stop ramp, with grain, breathing slowly (`ui/art.tsx`). Group covers are small versions of the same art.
- **Type**: Archivo Expanded Black for headlines and numbers, Archivo Expanded Light for section
  labels, Figtree for body text. These are static instances generated from the variable fonts and live in `assets/fonts/`.
- **Motion**: fade and rise once, 650 ms on `cubic-bezier(.3,.95,.85,1)`, 100 ms stagger. Hero numbers count up.
  No springs, no bounce (`ui/motion.ts`).
- No emoji in the UI. Sentence case. Short, second-person copy.

## Architecture

```
┌──────────── Phone (Expo) ────────────┐        ┌──────────────── Cloudflare Worker ────────────────┐
│ LiveStore (expo-sqlite)              │  WS    │ /?storeId=…  → auth (JWT) + membership (D1)       │
│  ├ user-<id>   txns, budgets, rules  │◀──────▶│              → SyncBackendDO (event log, per store)│
│  └ group-<id>  members, expenses,    │        │                 onPush: validates expense totals,  │
│                settlements, activity │        │                 member claims, creator             │
│ every read = local SQL, instant      │  HTTPS │ Hono API: signup / Google OAuth / invites / inbox │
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
cp apps/server/.dev.vars.example apps/server/.dev.vars   # then fill JWT_SECRET / TOKEN_ENC_KEY
pnpm --filter @splitter/server db:migrate:local
pnpm dev:server

# app
cd apps/mobile
npx expo run:ios            # or: npx expo run:android  (then: adb reverse tcp:8791 tcp:8791)
```

The app talks to `http://localhost:8791` on the iOS simulator and `10.0.2.2:8791` on the Android
emulator. For a phone on Wi‑Fi set `EXPO_PUBLIC_API_URL=http://<your-mac-ip>:8791`.

**Try the full loop without Gmail**: *You → Developer → “Swiggy · HDFC card”* sends a realistic bank
alert through the server parser → inbox → review queue (and a push when push is configured).

## Tests

```sh
pnpm --filter @splitter/core test        # money, splits, balances, 25+ real-format bank alerts
pnpm --filter @splitter/schema test      # materializers + ledger on a real in-memory LiveStore
node --experimental-strip-types apps/server/test/sync-e2e.ts   # needs `pnpm dev:server` running
```

`sync-e2e.ts` runs two real LiveStore clients against the Worker: offline group creation →
reconnect → invite/join → concurrent writes converge → authorisation (403/401) → server rejects
invalid expenses → idempotent mail imports. `apps/server/test/second-user.ts <INVITE_CODE>` acts as
another person for manual multi-device testing.

## Production setup

### 1. Cloudflare

```sh
cd apps/server
npx wrangler login
npx wrangler d1 create splitter                 # put the id into wrangler.jsonc → database_id
npx wrangler d1 migrations apply splitter --remote
npx wrangler secret put JWT_SECRET              # openssl rand -hex 32
npx wrangler secret put TOKEN_ENC_KEY           # openssl rand -base64 32
npx wrangler deploy
```

Set `PUBLIC_URL` (and `DEV_MODE: "false"`) in `wrangler.jsonc` vars. Free plan is fine to start
(~500 daily users with Gmail push; the 10 ms CPU limit is the first thing you'd hit → $5/mo plan).

### 2. Gmail (optional — forwarding works without it)

1. Google Cloud project → enable **Gmail API** → OAuth consent screen (External). Publish it as
   **In production** (unverified is fine for ≤100 users; *Testing* mode expires tokens every 7 days).
2. Create an OAuth client of type **Web application**, redirect URI `${PUBLIC_URL}/auth/google/callback`.
   Put the client id in `GOOGLE_CLIENT_ID` (vars) and `wrangler secret put GOOGLE_CLIENT_SECRET`.
3. Real-time push (else the cron polls every 10 min): create a Pub/Sub topic, grant
   `gmail-api-push@system.gserviceaccount.com` the *Pub/Sub Publisher* role, set
   `GMAIL_PUBSUB_TOPIC=projects/<p>/topics/<t>`, `wrangler secret put PUBSUB_VERIFY_TOKEN`, and add a push
   subscription to `${PUBLIC_URL}/gmail/push?token=<PUBSUB_VERIFY_TOKEN>`.

`gmail.readonly` is a restricted scope: >100 users needs Google verification + a yearly CASA audit.

### 3. Forwarding address (any provider)

Cloudflare dashboard → your domain → **Email Routing** → catch-all → *Send to Worker* `splitter-server`.
Set `INBOUND_EMAIL_DOMAIN`. Users forward bank alerts to `t_<token>@<domain>` (shown in the app); the
Gmail forwarding confirmation code is captured and displayed in the app.

### 4. Push notifications + builds

```sh
cd apps/mobile
npx eas-cli init        # writes extra.eas.projectId → enables Expo push tokens
npx eas-cli build -p ios --profile preview     # set EXPO_PUBLIC_API_URL in eas.json first
npx eas-cli build -p android --profile preview
```

### 5. Optional: Workers AI fallback

Uncomment `"ai": { "binding": "AI" }` in `wrangler.jsonc` to parse unknown alert formats with
Llama 3.3 (free tier: 10k neurons/day). Known banks never hit the LLM.

## Notes & limits

- Expo **SDK 54** is pinned because LiveStore's Expo adapter (0.5.1) targets `expo-sqlite@16`.
  `patches/@livestore__adapter-expo@0.5.1.patch` fixes a first-boot crash in that adapter.
- Concurrent edits of the *same* expense: last write wins (shown in activity). Adds never conflict.
- Notification action buttons open the app to finish the split (reliable on both platforms).
- Some banks only send UPI alerts by SMS; ask users to enable email alerts in netbanking.
